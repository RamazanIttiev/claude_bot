import type { DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataSource } from "../../src/database/data-source.js";
import { createRequestQuota } from "../../src/quota/request-quota.js";
import { clearTables } from "../support/db.js";

const TEST_DATABASE_URL =
	process.env.TEST_DATABASE_URL ?? "postgres://bot:bot@localhost:5433/bot";

const WEEKLY_LIMIT = 3;
const WEDNESDAY = new Date("2026-12-02T15:30:00Z");
const NEXT_MONDAY = new Date("2026-12-07T00:00:00Z");

let dataSource: DataSource;

beforeAll(async () => {
	dataSource = createDataSource({ url: TEST_DATABASE_URL });
	await dataSource.initialize();
	await dataSource.runMigrations();
});

afterAll(async () => {
	await dataSource.destroy();
});

beforeEach(async () => {
	await clearTables(dataSource);
});

const quota = () =>
	createRequestQuota({
		database: dataSource,
		limit: WEEKLY_LIMIT,
		period: "week",
	});

describe("weekly request quota", () => {
	it("allows a first request and reports one of the weekly limit used", async () => {
		const result = await quota().tryConsume({ userId: 1, now: WEDNESDAY });

		expect(result).toEqual({
			allowed: true,
			used: 1,
			limit: WEEKLY_LIMIT,
			resetsAt: NEXT_MONDAY,
		});
	});

	it("counts every allowed request up to the weekly limit", async () => {
		const requests = quota();
		await requests.tryConsume({ userId: 1, now: WEDNESDAY });
		await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const third = await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		expect(third).toEqual({
			allowed: true,
			used: 3,
			limit: WEEKLY_LIMIT,
			resetsAt: NEXT_MONDAY,
		});
	});

	it("refuses the request after the limit and tells when the week resets", async () => {
		const requests = quota();
		for (let request = 0; request < WEEKLY_LIMIT; request += 1)
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const refused = await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		expect(refused).toEqual({
			allowed: false,
			used: WEEKLY_LIMIT,
			limit: WEEKLY_LIMIT,
			resetsAt: NEXT_MONDAY,
		});
	});

	it("does not count refused requests", async () => {
		const requests = quota();
		for (let request = 0; request < WEEKLY_LIMIT + 2; request += 1)
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const nextWeek = await requests.tryConsume({
			userId: 1,
			now: NEXT_MONDAY,
		});

		expect(nextWeek).toMatchObject({ allowed: true, used: 1 });
	});

	it("starts a new week on Monday 00:00 UTC", async () => {
		const requests = quota();
		const sundayNight = new Date("2026-12-06T23:59:59.999Z");
		for (let request = 0; request < WEEKLY_LIMIT; request += 1)
			await requests.tryConsume({ userId: 1, now: sundayNight });

		const stillThisWeek = await requests.tryConsume({
			userId: 1,
			now: sundayNight,
		});
		const mondayMorning = await requests.tryConsume({
			userId: 1,
			now: NEXT_MONDAY,
		});

		expect(stillThisWeek).toMatchObject({ allowed: false });
		expect(mondayMorning).toEqual({
			allowed: true,
			used: 1,
			limit: WEEKLY_LIMIT,
			resetsAt: new Date("2026-12-14T00:00:00Z"),
		});
	});

	it("counts the week from the Monday it started, including on a Monday", async () => {
		const monday = new Date("2026-11-30T00:00:00Z");

		const result = await quota().tryConsume({ userId: 1, now: monday });

		expect(result).toMatchObject({
			resetsAt: new Date("2026-12-07T00:00:00Z"),
		});
	});

	it("keeps each user's count separate", async () => {
		const requests = quota();
		for (let request = 0; request < WEEKLY_LIMIT; request += 1)
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const otherUser = await requests.tryConsume({ userId: 2, now: WEDNESDAY });

		expect(otherUser).toMatchObject({ allowed: true, used: 1 });
	});

	it("never lets simultaneous requests exceed the limit", async () => {
		const requests = quota();

		const results = await Promise.all(
			Array.from({ length: WEEKLY_LIMIT + 4 }, () =>
				requests.tryConsume({ userId: 1, now: WEDNESDAY }),
			),
		);

		expect(results.filter((result) => result.allowed)).toHaveLength(
			WEEKLY_LIMIT,
		);
	});

	describe("reading usage", () => {
		it("reports zero used and the reset date when the user has no row yet", async () => {
			const result = await quota().usage({ userId: 1, now: WEDNESDAY });

			expect(result).toEqual({
				used: 0,
				limit: WEEKLY_LIMIT,
				resetsAt: NEXT_MONDAY,
			});
		});

		it("reports the count of this week without consuming a request", async () => {
			const requests = quota();
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });

			const first = await requests.usage({ userId: 1, now: WEDNESDAY });
			const second = await requests.usage({ userId: 1, now: WEDNESDAY });
			const next = await requests.tryConsume({ userId: 1, now: WEDNESDAY });

			expect(first).toEqual({
				used: 2,
				limit: WEEKLY_LIMIT,
				resetsAt: NEXT_MONDAY,
			});
			expect(second).toEqual(first);
			expect(next).toMatchObject({ used: 3 });
		});

		it("ignores the count of a previous week and other users", async () => {
			const requests = quota();
			await requests.tryConsume({ userId: 1, now: WEDNESDAY });
			await requests.tryConsume({ userId: 2, now: NEXT_MONDAY });

			const result = await requests.usage({ userId: 1, now: NEXT_MONDAY });

			expect(result).toMatchObject({ used: 0 });
		});
	});
});

const DAILY_LIMIT = 2;
const THURSDAY = new Date("2026-12-03T00:00:00Z");

const daily = () =>
	createRequestQuota({
		database: dataSource,
		limit: DAILY_LIMIT,
		period: "day",
	});

describe("daily request quota", () => {
	it("counts requests and resets at the next 00:00 UTC", async () => {
		const result = await daily().tryConsume({ userId: 1, now: WEDNESDAY });

		expect(result).toEqual({
			allowed: true,
			used: 1,
			limit: DAILY_LIMIT,
			resetsAt: THURSDAY,
		});
	});

	it("refuses after the daily limit without counting the refusal", async () => {
		const requests = daily();
		await requests.tryConsume({ userId: 1, now: WEDNESDAY });
		await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const refused = await requests.tryConsume({ userId: 1, now: WEDNESDAY });
		const nextDay = await requests.tryConsume({ userId: 1, now: THURSDAY });

		expect(refused).toEqual({
			allowed: false,
			used: DAILY_LIMIT,
			limit: DAILY_LIMIT,
			resetsAt: THURSDAY,
		});
		expect(nextDay).toMatchObject({ allowed: true, used: 1 });
	});

	it("starts a new day at exactly 00:00 UTC", async () => {
		const requests = daily();
		const lastMoment = new Date("2026-12-02T23:59:59.999Z");
		await requests.tryConsume({ userId: 1, now: lastMoment });
		await requests.tryConsume({ userId: 1, now: lastMoment });

		const sameDay = await requests.tryConsume({ userId: 1, now: lastMoment });
		const newDay = await requests.tryConsume({ userId: 1, now: THURSDAY });

		expect(sameDay).toMatchObject({ allowed: false });
		expect(newDay).toMatchObject({ allowed: true, used: 1 });
	});

	it("has its own counter, separate from the weekly one", async () => {
		const requests = daily();
		for (let request = 0; request < WEEKLY_LIMIT; request += 1)
			await quota().tryConsume({ userId: 1, now: WEDNESDAY });

		const result = await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		expect(result).toMatchObject({ allowed: true, used: 1 });
		expect(await quota().usage({ userId: 1, now: WEDNESDAY })).toMatchObject({
			used: WEEKLY_LIMIT,
		});
	});

	it("reports usage without consuming", async () => {
		const requests = daily();
		await requests.tryConsume({ userId: 1, now: WEDNESDAY });

		const first = await requests.usage({ userId: 1, now: WEDNESDAY });
		const second = await requests.usage({ userId: 1, now: WEDNESDAY });

		expect(first).toEqual({
			used: 1,
			limit: DAILY_LIMIT,
			resetsAt: THURSDAY,
		});
		expect(second).toEqual(first);
	});
});
