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

export type SettleInput = {
	readonly userId: number;
	readonly reserved: bigint;
	readonly model: string;
	readonly usage: Usage;
	readonly cost: bigint;
};

export type CreditLedger = {
	reserve(input: {
		readonly userId: number;
		readonly maxCost: bigint;
	}): Promise<bigint>;
	settle(input: SettleInput): Promise<{ readonly charged: bigint }>;
	release(input: {
		readonly userId: number;
		readonly reserved: bigint;
	}): Promise<void>;
	grantPayment(input: GrantPaymentInput): Promise<GrantPaymentResult>;
	balanceOf(userId: number): Promise<bigint>;
	recordUsage(input: RecordUsageInput): Promise<{ readonly charged: bigint }>;
};

const LOCK = { mode: "pessimistic_write" } as const;

const smaller = (first: bigint, second: bigint): bigint => {
	// Stryker disable next-line EqualityOperator: at equal amounts both branches return the same value
	if (first < second) return first;
	return second;
};

const excess = (amount: bigint, limit: bigint): bigint => {
	// Stryker disable next-line EqualityOperator: at equal amounts the excess is 0 either way
	if (amount > limit) return amount - limit;
	return 0n;
};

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
	reserve: ({ userId, maxCost }) =>
		database.transaction(async (manager) => {
			const balances = manager.getRepository(BalanceEntity);
			const row = await balances.findOne({ where: { userId }, lock: LOCK });
			const available = row?.credits ?? 0n;
			const held = smaller(available, maxCost);
			if (held > 0n)
				await balances.update(
					{ userId },
					{ credits: available - held, updatedAt: new Date() },
				);
			return held;
		}),
	settle: ({ userId, reserved, model, usage, cost }) =>
		database.transaction(async (manager) => {
			const balances = manager.getRepository(BalanceEntity);
			const row = await balances.findOneOrFail({
				where: { userId },
				lock: LOCK,
			});
			const refund = excess(reserved, cost);
			const wanted = excess(cost, reserved);
			const extra = smaller(wanted, row.credits);
			const charged = cost - (wanted - extra);
			if (refund > 0n || extra > 0n)
				await balances.update(
					{ userId },
					{ credits: row.credits + refund - extra, updatedAt: new Date() },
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
				tier: "paid",
			});
			return { charged };
		}),
	release: ({ userId, reserved }) =>
		database.transaction(async (manager) => {
			const balances = manager.getRepository(BalanceEntity);
			const row = await balances.findOneOrFail({
				where: { userId },
				lock: LOCK,
			});
			await balances.update(
				{ userId },
				{ credits: row.credits + reserved, updatedAt: new Date() },
			);
		}),
	recordUsage: ({ userId, model, usage, cost, billable, tier }) =>
		database.transaction(async (manager) => {
			const balances = manager.getRepository(BalanceEntity);
			const row = billable
				? await balances.findOne({ where: { userId }, lock: LOCK })
				: null;
			const available = row?.credits ?? 0n;
			const charged = smaller(available, cost);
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
