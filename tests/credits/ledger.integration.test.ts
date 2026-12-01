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
		await seed(1, 100);
		await seed(2, 100);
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
		expect(await ledger.balanceOf(2)).toBe(100n);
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

describe("credit unit migration", () => {
	const amounts = async () => ({
		balances: await dataSource.query(
			"SELECT credits::text AS credits FROM balances ORDER BY user_id",
		),
		payments: await dataSource.query(
			"SELECT credits::text AS credits FROM payments ORDER BY telegram_payment_charge_id",
		),
		usage: await dataSource.query(
			"SELECT cost_credits::text AS cost, charged_credits::text AS charged FROM usage_log ORDER BY id",
		),
	});

	it("converts every stored amount from micro-USD to credits (100 micro-USD each) and back", async () => {
		await dataSource.undoLastMigration();
		await dataSource.query(
			"INSERT INTO balances (user_id, credits) VALUES (1, 123456789), (2, 99)",
		);
		await dataSource.query(
			"INSERT INTO payments (telegram_payment_charge_id, user_id, stars, credits, payload) VALUES ('a', 1, 230, 996590, 'p'), ('b', 2, 1, 50, 'p')",
		);
		await dataSource.query(
			"INSERT INTO usage_log (user_id, model, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cost_credits, charged_credits) VALUES (1, 'm', 1, 1, 0, 0, 2550, 1999)",
		);

		await dataSource.runMigrations();

		expect(await amounts()).toEqual({
			balances: [{ credits: "1234567" }, { credits: "0" }],
			payments: [{ credits: "9965" }, { credits: "1" }],
			usage: [{ cost: "25", charged: "19" }],
		});

		await dataSource.undoLastMigration();

		expect(await amounts()).toEqual({
			balances: [{ credits: "123456700" }, { credits: "0" }],
			payments: [{ credits: "996500" }, { credits: "100" }],
			usage: [{ cost: "2500", charged: "1900" }],
		});

		await dataSource.runMigrations();
	});
});
