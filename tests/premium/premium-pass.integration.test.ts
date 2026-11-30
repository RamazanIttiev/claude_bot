import type { DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataSource } from "../../src/database/data-source.js";
import {
	createPremiumPass,
	PREMIUM_DAYS,
} from "../../src/premium/premium-pass.js";
import { clearTables } from "../support/db.js";

const TEST_DATABASE_URL =
	process.env.TEST_DATABASE_URL ?? "postgres://bot:bot@localhost:5433/bot";

const NOW = new Date("2026-12-02T15:30:00Z");
const DAY_MS = 86_400_000;
const afterDays = (from: Date, days: number) =>
	new Date(from.getTime() + days * DAY_MS);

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

const pass = () => createPremiumPass({ database: dataSource });
const purchase = (chargeId: string, now: Date, userId = 1) => ({
	userId,
	chargeId,
	stars: 250,
	payload: "premium:250",
	now,
});

describe("premium pass", () => {
	it("is 30 days long", () => {
		expect(PREMIUM_DAYS).toBe(30);
	});

	it("is inactive for a user who never paid", async () => {
		expect(await pass().isActive({ userId: 1, now: NOW })).toBe(false);
	});

	it("grants 30 days from now on a first purchase", async () => {
		const result = await pass().grant(purchase("c1", NOW));

		expect(result).toEqual({
			kind: "granted",
			expiresAt: afterDays(NOW, 30),
		});
		expect(await pass().isActive({ userId: 1, now: NOW })).toBe(true);
	});

	it("is active just before the expiry and inactive at it", async () => {
		await pass().grant(purchase("c1", NOW));
		const expiry = afterDays(NOW, 30);

		expect(
			await pass().isActive({ userId: 1, now: new Date(expiry.getTime() - 1) }),
		).toBe(true);
		expect(await pass().isActive({ userId: 1, now: expiry })).toBe(false);
	});

	it("extends from the current expiry when bought again while active", async () => {
		await pass().grant(purchase("c1", NOW));
		const later = afterDays(NOW, 10);

		const result = await pass().grant(purchase("c2", later));

		expect(result).toEqual({
			kind: "granted",
			expiresAt: afterDays(NOW, 60),
		});
	});

	it("starts from now when the previous pass has expired", async () => {
		await pass().grant(purchase("c1", NOW));
		const later = afterDays(NOW, 40);

		const result = await pass().grant(purchase("c2", later));

		expect(result).toEqual({
			kind: "granted",
			expiresAt: afterDays(later, 30),
		});
	});

	it("grants nothing for a repeated charge id", async () => {
		await pass().grant(purchase("c1", NOW));

		const result = await pass().grant(purchase("c1", afterDays(NOW, 1)));

		expect(result).toEqual({ kind: "duplicate" });
		expect(await pass().isActive({ userId: 1, now: afterDays(NOW, 31) })).toBe(
			false,
		);
	});

	it("grants once when the same charge arrives in parallel", async () => {
		const results = await Promise.all(
			Array.from({ length: 5 }, () => pass().grant(purchase("c1", NOW))),
		);

		expect(results.filter((r) => r.kind === "granted")).toHaveLength(1);
		expect(await pass().isActive({ userId: 1, now: afterDays(NOW, 29) })).toBe(
			true,
		);
		expect(await pass().isActive({ userId: 1, now: afterDays(NOW, 30) })).toBe(
			false,
		);
	});

	it("stacks parallel purchases with different charge ids without losing days", async () => {
		await Promise.all([
			pass().grant(purchase("c1", NOW)),
			pass().grant(purchase("c2", NOW)),
		]);

		expect(await pass().isActive({ userId: 1, now: afterDays(NOW, 59) })).toBe(
			true,
		);
		expect(await pass().isActive({ userId: 1, now: afterDays(NOW, 60) })).toBe(
			false,
		);
	});

	it("extends a user's own expiry, never another user's", async () => {
		await pass().grant(purchase("c1", afterDays(NOW, 20), 2));

		const result = await pass().grant(purchase("c2", NOW, 1));

		expect(result).toEqual({ kind: "granted", expiresAt: afterDays(NOW, 30) });
	});

	it("keeps passes of different users apart", async () => {
		await pass().grant(purchase("c1", NOW, 1));

		expect(await pass().isActive({ userId: 2, now: NOW })).toBe(false);
	});
});
