import type { DataSource } from "typeorm";
import { RequestUsageEntity } from "../database/entities/index.js";

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const LOCK = { mode: "pessimistic_write" } as const;

export type QuotaResult = {
	readonly allowed: boolean;
	readonly used: number;
	readonly limit: number;
	readonly resetsAt: Date;
};

export type RequestQuota = {
	tryConsume(input: { userId: number; now: Date }): Promise<QuotaResult>;
};

const weekStart = (now: Date): Date => {
	const daysSinceMonday = (now.getUTCDay() + WEEK_DAYS - 1) % WEEK_DAYS;
	return new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
			daysSinceMonday * DAY_MS,
	);
};

export const createRequestQuota = ({
	database,
	weeklyLimit,
}: {
	readonly database: Pick<DataSource, "transaction">;
	readonly weeklyLimit: number;
}): RequestQuota => ({
	tryConsume: async ({ userId, now }) => {
		const windowStart = weekStart(now);
		const resetsAt = new Date(windowStart.getTime() + WEEK_DAYS * DAY_MS);
		return database.transaction(async (manager) => {
			const windows = manager.getRepository(RequestUsageEntity);
			await windows
				.createQueryBuilder()
				.insert()
				.values({ userId, windowStart, count: 0 })
				.orIgnore()
				.execute();
			const row = await windows.findOneOrFail({
				where: { userId, windowStart },
				lock: LOCK,
			});
			if (row.count >= weeklyLimit)
				return {
					allowed: false,
					used: row.count,
					limit: weeklyLimit,
					resetsAt,
				};
			const used = row.count + 1;
			await windows.update({ userId, windowStart }, { count: used });
			return { allowed: true, used, limit: weeklyLimit, resetsAt };
		});
	},
});
