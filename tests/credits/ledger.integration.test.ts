import type { DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Usage } from "../../src/claude/claude-client.js";
import {
	type CreditLedger,
	createPostgresLedger,
} from "../../src/credits/ledger.js";
import { createDataSource } from "../../src/database/data-source.js";
import {
	balances,
	clearTables,
	paymentRows,
	seedBalance,
	usageRows,
} from "../support/db.js";
import { testDatabaseUrl } from "../support/test-database.js";

const usage = (overrides: Partial<Usage> = {}): Usage => ({
	inputTokens: 10,
	outputTokens: 20,
	cacheCreationInputTokens: 1,
	cacheReadInputTokens: 2,
	...overrides,
});

const TEST_DATABASE_URL = testDatabaseUrl();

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

const seed = (userId: number, credits: number | bigint) =>
	seedBalance(dataSource, userId, credits);

const logRows = () => usageRows(dataSource);

describe("postgres credit ledger", () => {
	it("reports a zero balance for a user without a balance row", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		expect(await ledger.balanceOf(42)).toBe(0n);
	});

	it("reports the stored balance", async () => {
		await seed(42, 500);
		const ledger = createPostgresLedger({ database: dataSource });

		expect(await ledger.balanceOf(42)).toBe(500n);
	});

	it("deducts the cost and writes a usage log row", async () => {
		await seed(42, 500);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 42,
			model: "m",
			usage: usage(),
			cost: 120n,
			billable: true,
			tier: "paid",
		});

		expect(result).toEqual({ charged: 120n });
		expect(await ledger.balanceOf(42)).toBe(380n);
		expect(await logRows()).toEqual([
			{
				user_id: "42",
				model: "m",
				input_tokens: 10,
				output_tokens: 20,
				cache_creation_input_tokens: 1,
				cache_read_input_tokens: 2,
				cost_credits: "120",
				charged_credits: "120",
				tier: "paid",
			},
		]);
	});

	it("can spend the balance down to exactly zero", async () => {
		await seed(42, 100);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 42,
			model: "m",
			usage: usage(),
			cost: 100n,
			billable: true,
			tier: "paid",
		});

		expect(result).toEqual({ charged: 100n });
		expect(await ledger.balanceOf(42)).toBe(0n);
	});

	it("never takes more than the balance and logs the full cost", async () => {
		await seed(42, 50);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 42,
			model: "m",
			usage: usage(),
			cost: 120n,
			billable: true,
			tier: "paid",
		});

		expect(result).toEqual({ charged: 50n });
		expect(await ledger.balanceOf(42)).toBe(0n);
		expect(await logRows()).toMatchObject([
			{ cost_credits: "120", charged_credits: "50" },
		]);
	});

	it("charges nothing and creates no balance row for a user without one", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 42,
			model: "m",
			usage: usage(),
			cost: 120n,
			billable: true,
			tier: "paid",
		});

		expect(result).toEqual({ charged: 0n });
		expect(await balances(dataSource)).toEqual([]);
		expect(await logRows()).toMatchObject([
			{ cost_credits: "120", charged_credits: "0" },
		]);
	});

	it("logs usage without touching the balance when not billable", async () => {
		await seed(42, 500);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 42,
			model: "m",
			usage: usage(),
			cost: 120n,
			billable: false,
			tier: "free",
		});

		expect(result).toEqual({ charged: 0n });
		expect(await ledger.balanceOf(42)).toBe(500n);
		expect(await logRows()).toMatchObject([
			{ cost_credits: "120", charged_credits: "0", tier: "free" },
		]);
	});

	it("logs the tier of an owner's request", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		await ledger.recordUsage({
			userId: 1,
			model: "m",
			usage: usage(),
			cost: 5n,
			billable: false,
			tier: "owner",
		});

		expect(await logRows()).toMatchObject([{ tier: "owner" }]);
	});

	it("rejects a tier the log does not know", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		await expect(
			ledger.recordUsage({
				userId: 1,
				model: "m",
				usage: usage(),
				cost: 5n,
				billable: false,
				tier: "vip" as never,
			}),
		).rejects.toThrowError();
	});

	it("never charges another user's balance when the payer has none", async () => {
		await seed(2, 100);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.recordUsage({
			userId: 1,
			model: "m",
			usage: usage(),
			cost: 30n,
			billable: true,
			tier: "paid",
		});

		expect(result).toEqual({ charged: 0n });
		expect(await ledger.balanceOf(2)).toBe(100n);
	});

	it("keeps users apart", async () => {
		await seed(2, 200);
		await seed(1, 100);
		const ledger = createPostgresLedger({ database: dataSource });

		await ledger.recordUsage({
			userId: 1,
			model: "m",
			usage: usage(),
			cost: 30n,
			billable: true,
			tier: "paid",
		});

		expect(await ledger.balanceOf(1)).toBe(70n);
		expect(await ledger.balanceOf(2)).toBe(200n);
	});

	it("serialises concurrent charges so the balance never goes below zero", async () => {
		await seed(42, 25);
		const ledger = createPostgresLedger({ database: dataSource });

		const results = await Promise.all(
			Array.from({ length: 3 }, () =>
				ledger.recordUsage({
					userId: 42,
					model: "m",
					usage: usage(),
					cost: 10n,
					billable: true,
					tier: "paid",
				}),
			),
		);

		expect(
			results.map((result) => result.charged).sort((a, b) => Number(a - b)),
		).toEqual([5n, 10n, 10n]);
		expect(await ledger.balanceOf(42)).toBe(0n);
	});

	it("rolls the balance back when the usage row cannot be written", async () => {
		await seed(42, 500);
		const ledger = createPostgresLedger({ database: dataSource });

		await expect(
			ledger.recordUsage({
				userId: 42,
				model: "m",
				usage: usage({ inputTokens: 2 ** 40 }),
				cost: 120n,
				billable: true,
				tier: "paid",
			}),
		).rejects.toThrowError();

		expect(await ledger.balanceOf(42)).toBe(500n);
		expect(await logRows()).toEqual([]);
	});

	it("refuses a negative balance at the database level", async () => {
		await expect(seed(42, -1)).rejects.toThrowError(/credits/);
	});
});

const grantInput = (
	overrides: Partial<Parameters<CreditLedger["grantPayment"]>[0]> = {},
) => ({
	userId: 42,
	chargeId: "charge-1",
	stars: 100,
	credits: 1_000_000n,
	payload: "pack:100",
	...overrides,
});

const payments = () => paymentRows(dataSource);

describe("payment grants", () => {
	it("creates the balance and records the payment for a new user", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.grantPayment(grantInput());

		expect(result).toEqual({ kind: "granted", balance: 1_000_000n });
		expect(await ledger.balanceOf(42)).toBe(1_000_000n);
		expect(await payments()).toEqual([
			{
				telegram_payment_charge_id: "charge-1",
				user_id: "42",
				stars: 100,
				credits: "1000000",
				payload: "pack:100",
			},
		]);
	});

	it("adds to an existing balance", async () => {
		await seed(42, 250);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.grantPayment(grantInput({ credits: 750n }));

		expect(result).toEqual({ kind: "granted", balance: 1000n });
		expect(await ledger.balanceOf(42)).toBe(1000n);
	});

	it("adds to the paying user's balance, not to another user's", async () => {
		await seed(7, 500);
		await seed(42, 250);
		const ledger = createPostgresLedger({ database: dataSource });

		const result = await ledger.grantPayment(grantInput({ credits: 750n }));

		expect(result).toEqual({ kind: "granted", balance: 1000n });
		expect(await ledger.balanceOf(42)).toBe(1000n);
		expect(await ledger.balanceOf(7)).toBe(500n);
	});

	it("does not grant twice for the same Telegram payment charge id", async () => {
		const ledger = createPostgresLedger({ database: dataSource });
		await ledger.grantPayment(grantInput());

		const again = await ledger.grantPayment(grantInput());

		expect(again).toEqual({ kind: "duplicate" });
		expect(await ledger.balanceOf(42)).toBe(1_000_000n);
		expect(await payments()).toHaveLength(1);
	});

	it("grants once when the same payment arrives concurrently", async () => {
		const ledger = createPostgresLedger({ database: dataSource });

		const results = await Promise.all(
			Array.from({ length: 5 }, () => ledger.grantPayment(grantInput())),
		);

		expect(results.filter((result) => result.kind === "granted")).toHaveLength(
			1,
		);
		expect(await ledger.balanceOf(42)).toBe(1_000_000n);
	});

	it("grants separate payments of the same user separately", async () => {
		const ledger = createPostgresLedger({ database: dataSource });
		await ledger.grantPayment(grantInput({ chargeId: "a" }));

		const second = await ledger.grantPayment(grantInput({ chargeId: "b" }));

		expect(second).toEqual({ kind: "granted", balance: 2_000_000n });
	});

	it("keeps no payment row when the balance cannot be updated", async () => {
		await seed(42, 9_223_372_036_854_775_807n);
		const ledger = createPostgresLedger({ database: dataSource });

		await expect(ledger.grantPayment(grantInput())).rejects.toThrowError();

		expect(await payments()).toEqual([]);
		expect(await ledger.balanceOf(42)).toBe(9_223_372_036_854_775_807n);
	});

	it.each([
		["credits", { credits: 0n }],
		["stars", { stars: 0 }],
	])(
		"refuses a payment with non-positive %s at the database level",
		async (_name, overrides) => {
			const ledger = createPostgresLedger({ database: dataSource });

			await expect(
				ledger.grantPayment(grantInput(overrides)),
			).rejects.toThrowError();
			expect(await ledger.balanceOf(42)).toBe(0n);
		},
	);
});

describe("credit migrations", () => {
	it("can be reverted and applied again", async () => {
		const runner = dataSource.createQueryRunner();
		await dataSource.undoLastMigration();
		expect(await runner.hasTable("chat_messages")).toBe(false);
		await dataSource.undoLastMigration();
		expect(await runner.hasColumn("usage_log", "tier")).toBe(false);
		await dataSource.undoLastMigration();
		expect(await runner.hasTable("request_usage")).toBe(false);
		await dataSource.undoLastMigration();
		expect(await runner.hasTable("payments")).toBe(false);
		await dataSource.undoLastMigration();
		expect(await runner.hasTable("balances")).toBe(false);
		expect(await runner.hasTable("usage_log")).toBe(false);
		await runner.release();

		await dataSource.runMigrations();

		expect(await balances(dataSource)).toEqual([]);
		expect(await paymentRows(dataSource)).toEqual([]);
		const after = dataSource.createQueryRunner();
		expect(await after.hasColumn("usage_log", "tier")).toBe(true);
		expect(await after.hasTable("chat_messages")).toBe(true);
		await after.release();
		await expect(
			createPostgresLedger({ database: dataSource }).recordUsage({
				userId: 1,
				model: "m",
				usage: usage(),
				cost: 1n,
				billable: false,
				tier: "vip" as never,
			}),
		).rejects.toThrowError();
	});
});

describe("reservations", () => {
	const ledger = () => createPostgresLedger({ database: dataSource });

	const balanceOfUser = (userId: number) => ledger().balanceOf(userId);

	const updatedAt = async (userId: number): Promise<Date> => {
		const [row] = await dataSource.query(
			"SELECT updated_at FROM balances WHERE user_id = $1",
			[userId],
		);
		return row.updated_at;
	};

	it("holds the worst-case cost out of the balance", async () => {
		await seed(1, 1_000n);

		const held = await ledger().reserve({ userId: 1, maxCost: 300n });

		expect(held).toBe(300n);
		expect(await balanceOfUser(1)).toBe(700n);
	});

	it("holds the whole balance when it is smaller than the worst case", async () => {
		await seed(1, 100n);

		const held = await ledger().reserve({ userId: 1, maxCost: 300n });

		expect(held).toBe(100n);
		expect(await balanceOfUser(1)).toBe(0n);
	});

	it.each([
		["no balance row", undefined],
		["an empty balance", 0n],
	])("holds nothing for a user with %s", async (_name, credits) => {
		if (credits !== undefined) await seed(1, credits);

		const held = await ledger().reserve({ userId: 1, maxCost: 300n });

		expect(held).toBe(0n);
		expect(await balances(dataSource)).toEqual(
			credits === undefined ? [] : [{ userId: 1, credits: 0n }],
		);
	});

	it("never holds more than the balance when requests arrive at once", async () => {
		await seed(1, 100n);

		const held = await Promise.all(
			Array.from({ length: 6 }, () =>
				ledger().reserve({ userId: 1, maxCost: 60n }),
			),
		);

		expect(held.reduce((sum, amount) => sum + amount, 0n)).toBe(100n);
		expect([...held].sort()).toEqual([0n, 0n, 0n, 0n, 100n - 60n, 60n].sort());
		expect(await balanceOfUser(1)).toBe(0n);
	});

	it("gives back what a cheaper request did not use and logs the real cost", async () => {
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		const result = await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 120n,
		});

		expect(result).toEqual({ charged: 120n });
		expect(await balanceOfUser(1)).toBe(880n);
		expect(
			(await logRows()).map((row) => [
				row.cost_credits,
				row.charged_credits,
				row.tier,
			]),
		).toEqual([["120", "120", "paid"]]);
	});

	it("charges exactly the hold when the cost equals it", async () => {
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		const result = await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 300n,
		});

		expect(result).toEqual({ charged: 300n });
		expect(await balanceOfUser(1)).toBe(700n);
	});

	it("takes the extra from the rest of the balance when the cost is above the hold", async () => {
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		const result = await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 450n,
		});

		expect(result).toEqual({ charged: 450n });
		expect(await balanceOfUser(1)).toBe(550n);
	});

	it("takes only what is left and logs the full cost when the balance cannot cover it", async () => {
		await seed(1, 100n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		const result = await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 450n,
		});

		expect(result).toEqual({ charged: 100n });
		expect(await balanceOfUser(1)).toBe(0n);
		expect(
			(await logRows()).map((row) => [row.cost_credits, row.charged_credits]),
		).toEqual([["450", "100"]]);
	});

	it("hands a released hold back to the balance", async () => {
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		await ledger().release({ userId: 1, reserved });

		expect(await balanceOfUser(1)).toBe(1_000n);
		expect(await logRows()).toEqual([]);
	});

	it("leaves another user's balance alone when holding", async () => {
		await seed(2, 500n);
		await seed(1, 1_000n);

		await ledger().reserve({ userId: 1, maxCost: 300n });

		expect(await balanceOfUser(1)).toBe(700n);
		expect(await balanceOfUser(2)).toBe(500n);
	});

	it("leaves another user's balance alone when settling", async () => {
		await seed(2, 500n);
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 100n,
		});

		expect(await balanceOfUser(1)).toBe(900n);
		expect(await balanceOfUser(2)).toBe(500n);
	});

	it("leaves another user's balance alone when releasing", async () => {
		await seed(2, 500n);
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });

		await ledger().release({ userId: 1, reserved });

		expect(await balanceOfUser(1)).toBe(1_000n);
		expect(await balanceOfUser(2)).toBe(500n);
	});

	it("does not rewrite a balance that holds nothing", async () => {
		await seed(1, 0n);
		const before = await updatedAt(1);

		await ledger().reserve({ userId: 1, maxCost: 300n });

		expect(await updatedAt(1)).toEqual(before);
	});

	it("does not rewrite a balance when the cost equals the hold", async () => {
		await seed(1, 1_000n);
		const reserved = await ledger().reserve({ userId: 1, maxCost: 300n });
		const before = await updatedAt(1);

		await ledger().settle({
			userId: 1,
			reserved,
			model: "m",
			usage: usage(),
			cost: 300n,
		});

		expect(await updatedAt(1)).toEqual(before);
	});

	it("keeps users' holds apart", async () => {
		await seed(1, 500n);
		await seed(2, 500n);

		await ledger().reserve({ userId: 1, maxCost: 200n });

		expect(await balanceOfUser(1)).toBe(300n);
		expect(await balanceOfUser(2)).toBe(500n);
	});
});
