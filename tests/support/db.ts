import type { DataSource } from "typeorm";
import {
	BalanceEntity,
	DailyRequestUsageEntity,
	PaymentEntity,
	PremiumAccessEntity,
	PremiumPaymentEntity,
	RequestUsageEntity,
	UsageLogEntity,
} from "../../src/database/entities/index.js";

export const clearTables = async (dataSource: DataSource): Promise<void> => {
	await dataSource.getRepository(RequestUsageEntity).clear();
	await dataSource.getRepository(DailyRequestUsageEntity).clear();
	await dataSource.getRepository(PremiumAccessEntity).clear();
	await dataSource.getRepository(PremiumPaymentEntity).clear();
	await dataSource.getRepository(UsageLogEntity).clear();
	await dataSource.getRepository(PaymentEntity).clear();
	await dataSource.getRepository(BalanceEntity).clear();
};

export const seedBalance = (
	dataSource: DataSource,
	userId: number,
	credits: number | bigint,
) =>
	dataSource
		.getRepository(BalanceEntity)
		.insert({ userId, credits: BigInt(credits) });

export const balances = async (dataSource: DataSource) =>
	(await dataSource.getRepository(BalanceEntity).find()).map((row) => ({
		userId: row.userId,
		credits: row.credits,
	}));

export const usageRows = async (dataSource: DataSource) =>
	(
		await dataSource
			.getRepository(UsageLogEntity)
			.find({ order: { id: "ASC" } })
	).map((row) => ({
		user_id: String(row.userId),
		model: row.model,
		input_tokens: row.inputTokens,
		output_tokens: row.outputTokens,
		cache_creation_input_tokens: row.cacheCreationInputTokens,
		cache_read_input_tokens: row.cacheReadInputTokens,
		cost_credits: String(row.costCredits),
		charged_credits: String(row.chargedCredits),
	}));

export const paymentRows = async (dataSource: DataSource) =>
	(
		await dataSource
			.getRepository(PaymentEntity)
			.find({ order: { createdAt: "ASC", telegramPaymentChargeId: "ASC" } })
	).map((row) => ({
		telegram_payment_charge_id: row.telegramPaymentChargeId,
		user_id: String(row.userId),
		stars: row.stars,
		credits: String(row.credits),
		payload: row.payload,
	}));
