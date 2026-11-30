import type { DataSource } from "typeorm";
import {
	DailyRequestUsageEntity,
	RequestUsageEntity,
} from "../database/entities/index.js";

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const LOCK = { mode: "pessimistic_write" } as const;

export type QuotaResult = {
	readonly allowed: boolean;
	readonly used: number;
	readonly limit: number;
	readonly resetsAt: Date;
};

export type QuotaUsage = {
	readonly used: number;
	readonly limit: number;
	readonly resetsAt: Date;
};

export type RequestQuota = {
	usage(input: { userId: number; now: Date }): Promise<QuotaUsage>;
	tryConsume(input: { userId: number; now: Date }): Promise<QuotaResult>;
};

export type QuotaPeriod = "week" | "day";

const dayStart = (now: Date): Date =>
	new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

const weekStart = (now: Date): Date => {
	const daysSinceMonday = (now.getUTCDay() + WEEK_DAYS - 1) % WEEK_DAYS;
	return new Date(dayStart(now).getTime() - daysSinceMonday * DAY_MS);
};

const PERIODS = {
	week: { entity: RequestUsageEntity, start: weekStart, days: WEEK_DAYS },
	day: { entity: DailyRequestUsageEntity, start: dayStart, days: 1 },
} as const;

export const createRequestQuota = ({
	database,
	limit,
	period,
}: {
	readonly database: Pick<DataSource, "transaction" | "getRepository">;
	readonly limit: number;
	readonly period: QuotaPeriod;
}): RequestQuota => {
	const { entity, start, days } = PERIODS[period];
	const resetOf = (windowStart: Date): Date =>
		new Date(windowStart.getTime() + days * DAY_MS);
	return {
		usage: async ({ userId, now }) => {
			const windowStart = start(now);
			const row = await database
				.getRepository(entity)
				.findOneBy({ userId, windowStart });
			return {
				used: row?.count ?? 0,
				limit: limit,
				resetsAt: resetOf(windowStart),
			};
		},
		tryConsume: async ({ userId, now }) => {
			const windowStart = start(now);
			const resetsAt = resetOf(windowStart);
			return database.transaction(async (manager) => {
				const windows = manager.getRepository(entity);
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
				if (row.count >= limit)
					return {
						allowed: false,
						used: row.count,
						limit: limit,
						resetsAt,
					};
				const used = row.count + 1;
				await windows.update({ userId, windowStart }, { count: used });
				return { allowed: true, used, limit: limit, resetsAt };
			});
		},
	};
};
