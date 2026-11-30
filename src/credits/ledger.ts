import type { DataSource } from "typeorm";
import type { Usage } from "../claude/claude-client.js";
import {
	BalanceEntity,
	PaymentEntity,
	UsageLogEntity,
} from "../database/entities/index.js";

export type RecordUsageInput = {
	readonly userId: number;
	readonly model: string;
	readonly usage: Usage;
	readonly cost: bigint;
	readonly billable: boolean;
	readonly tier: "free" | "paid" | "owner";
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

const LOCK = { mode: "pessimistic_write" } as const;

export const createPostgresLedger = ({
	database,
}: {
	readonly database: Pick<DataSource, "transaction" | "getRepository">;
}): CreditLedger => ({
	balanceOf: async (userId) => {
		const row = await database
			.getRepository(BalanceEntity)
			.findOneBy({ userId });
		return row?.credits ?? 0n;
	},
	grantPayment: ({ userId, chargeId, stars, credits, payload }) =>
		database.transaction(async (manager) => {
			const inserted = await manager
				.getRepository(PaymentEntity)
				.createQueryBuilder()
				.insert()
				.values({
					telegramPaymentChargeId: chargeId,
					userId,
					stars,
					credits,
					payload,
				})
				.orIgnore()
				.returning("telegram_payment_charge_id")
				.execute();
			if (inserted.raw.length === 0) return { kind: "duplicate" } as const;
			const balances = manager.getRepository(BalanceEntity);
			await balances
				.createQueryBuilder()
				.insert()
				.values({ userId, credits: 0n })
				.orIgnore()
				.execute();
			const row = await balances.findOneOrFail({
				where: { userId },
				lock: LOCK,
			});
			const balance = row.credits + credits;
			await balances.update(
				{ userId },
				{ credits: balance, updatedAt: new Date() },
			);
			return { kind: "granted", balance } as const;
		}),
	recordUsage: ({ userId, model, usage, cost, billable, tier }) =>
		database.transaction(async (manager) => {
			const balances = manager.getRepository(BalanceEntity);
			const row = billable
				? await balances.findOne({ where: { userId }, lock: LOCK })
				: null;
			const available = row?.credits ?? 0n;
			const charged = available < cost ? available : cost;
			if (charged > 0n)
				await balances.update(
					{ userId },
					{ credits: available - charged, updatedAt: new Date() },
				);
			await manager.getRepository(UsageLogEntity).insert({
				userId,
				model,
				inputTokens: usage.inputTokens,
				outputTokens: usage.outputTokens,
				cacheCreationInputTokens: usage.cacheCreationInputTokens,
				cacheReadInputTokens: usage.cacheReadInputTokens,
				costCredits: cost,
				chargedCredits: charged,
				tier,
			});
			return { charged };
		}),
});
