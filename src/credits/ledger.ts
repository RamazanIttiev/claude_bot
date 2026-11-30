import type { DataSource } from "typeorm";
import type { Usage } from "../claude/claude-client.js";

export type RecordUsageInput = {
	readonly userId: number;
	readonly model: string;
	readonly usage: Usage;
	readonly cost: bigint;
	readonly billable: boolean;
};

export type GrantPaymentInput = {
	readonly userId: number;
	readonly chargeId: string;
	readonly stars: number;
	readonly credits: bigint;
	readonly payload: string;
};

export type GrantPaymentResult =
	| { readonly kind: "granted"; readonly balance: bigint }
	| { readonly kind: "duplicate" };

export type CreditLedger = {
	grantPayment(input: GrantPaymentInput): Promise<GrantPaymentResult>;
	balanceOf(userId: number): Promise<bigint>;
	recordUsage(input: RecordUsageInput): Promise<{ readonly charged: bigint }>;
};

type BalanceRow = { readonly credits: string };
type ChargeRow = { readonly charged: string };

export const createPostgresLedger = ({
	database,
}: {
	readonly database: Pick<DataSource, "transaction" | "query">;
}): CreditLedger => ({
	grantPayment: ({ userId, chargeId, stars, credits, payload }) =>
		database.transaction(async (manager) => {
			const inserted: unknown[] = await manager.query(
				`INSERT INTO payments (telegram_payment_charge_id, user_id, stars, credits, payload)
				 VALUES ($1, $2, $3, $4::bigint, $5)
				 ON CONFLICT (telegram_payment_charge_id) DO NOTHING
				 RETURNING 1`,
				[chargeId, userId, stars, String(credits), payload],
			);
			if (inserted.length === 0) return { kind: "duplicate" } as const;
			const [row]: [BalanceRow] = await manager.query(
				`INSERT INTO balances (user_id, credits) VALUES ($1, $2::bigint)
				 ON CONFLICT (user_id) DO UPDATE
				 SET credits = balances.credits + EXCLUDED.credits, updated_at = now()
				 RETURNING credits::text AS credits`,
				[userId, String(credits)],
			);
			return { kind: "granted", balance: BigInt(row.credits) } as const;
		}),
	balanceOf: async (userId) => {
		const rows: BalanceRow[] = await database.query(
			"SELECT credits::text AS credits FROM balances WHERE user_id = $1",
			[userId],
		);
		return BigInt(rows[0]?.credits ?? 0);
	},
	recordUsage: ({ userId, model, usage, cost, billable }) =>
		database.transaction(async (manager) => {
			const rows: ChargeRow[] = billable
				? await manager.query(
						"SELECT LEAST(credits, $2::bigint)::text AS charged FROM balances WHERE user_id = $1 FOR UPDATE",
						[userId, String(cost)],
					)
				: [];
			const charged = BigInt(rows[0]?.charged ?? 0);
			if (charged > 0n)
				await manager.query(
					"UPDATE balances SET credits = credits - $2::bigint, updated_at = now() WHERE user_id = $1",
					[userId, String(charged)],
				);
			await manager.query(
				`INSERT INTO usage_log (
					user_id, model, input_tokens, output_tokens,
					cache_creation_input_tokens, cache_read_input_tokens,
					cost_credits, charged_credits
				) VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8::bigint)`,
				[
					userId,
					model,
					usage.inputTokens,
					usage.outputTokens,
					usage.cacheCreationInputTokens,
					usage.cacheReadInputTokens,
					String(cost),
					String(charged),
				],
			);
			return { charged };
		}),
});
