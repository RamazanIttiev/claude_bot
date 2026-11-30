import type { DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Usage } from "../claude/claude-client.js";
import { createDataSource } from "../database/data-source.js";
import { createPostgresLedger } from "./ledger.js";

const usage = (overrides: Partial<Usage> = {}): Usage => ({
	inputTokens: 10,
	outputTokens: 20,
	cacheCreationInputTokens: 1,
	cacheReadInputTokens: 2,
	...overrides,
});

const TEST_DATABASE_URL =
	process.env.TEST_DATABASE_URL ?? "postgres://bot:bot@localhost:5433/bot";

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
	await dataSource.query("TRUNCATE usage_log, balances RESTART IDENTITY");
});

const seed = (userId: number, credits: number) =>
	dataSource.query("INSERT INTO balances (user_id, credits) VALUES ($1, $2)", [
		userId,
		credits,
	]);

const logRows = (): Promise<Record<string, unknown>[]> =>
	dataSource.query(
		`SELECT user_id::text, model, input_tokens, output_tokens,
			cache_creation_input_tokens, cache_read_input_tokens,
			cost_credits::text, charged_credits::text
		 FROM usage_log ORDER BY id`,
	);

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
		});

		expect(result).toEqual({ charged: 0n });
		expect(await dataSource.query("SELECT 1 FROM balances")).toEqual([]);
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
		});

		expect(result).toEqual({ charged: 0n });
		expect(await ledger.balanceOf(42)).toBe(500n);
		expect(await logRows()).toMatchObject([
			{ cost_credits: "120", charged_credits: "0" },
		]);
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
			}),
		).rejects.toThrowError();

		expect(await ledger.balanceOf(42)).toBe(500n);
		expect(await logRows()).toEqual([]);
	});

	it("refuses a negative balance at the database level", async () => {
		await expect(seed(42, -1)).rejects.toThrowError(/credits/);
	});
});

describe("credit migrations", () => {
	it("can be reverted and applied again", async () => {
		await dataSource.undoLastMigration();
		expect(
			await dataSource.query(
				"SELECT to_regclass('balances') AS balances, to_regclass('usage_log') AS log",
			),
		).toEqual([{ balances: null, log: null }]);

		await dataSource.runMigrations();

		expect(await dataSource.query("SELECT 1 FROM balances")).toEqual([]);
	});
});
