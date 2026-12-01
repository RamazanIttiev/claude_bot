import type { DataSource } from "typeorm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPostgresHistory } from "../../src/chat/postgres-history.js";
import { createDataSource } from "../../src/database/data-source.js";
import { clearTables } from "../support/db.js";
import { testDatabaseUrl } from "../support/test-database.js";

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

const history = () => createPostgresHistory({ database: dataSource });

describe("postgres history", () => {
	it("is empty for an unknown user", async () => {
		expect(await history().load(1)).toEqual([]);
	});

	it("returns appended messages in order", async () => {
		await history().append(1, [{ role: "user", content: "a" }]);
		await history().append(1, [
			{ role: "assistant", content: "b" },
			{ role: "user", content: "c" },
		]);

		expect(await history().load(1)).toEqual([
			{ role: "user", content: "a" },
			{ role: "assistant", content: "b" },
			{ role: "user", content: "c" },
		]);
	});

	it("survives a restart: a new store over the same database sees earlier messages", async () => {
		await createPostgresHistory({ database: dataSource }).append(1, [
			{ role: "user", content: "before restart" },
		]);

		const afterRestart = createPostgresHistory({ database: dataSource });

		expect(await afterRestart.load(1)).toEqual([
			{ role: "user", content: "before restart" },
		]);
	});

	it("keeps users apart", async () => {
		await history().append(1, [{ role: "user", content: "a" }]);

		expect(await history().load(2)).toEqual([]);
	});

	it("clears only the given user", async () => {
		await history().append(1, [{ role: "user", content: "a" }]);
		await history().append(2, [{ role: "user", content: "b" }]);

		await history().clear(1);

		expect(await history().load(1)).toEqual([]);
		expect(await history().load(2)).toEqual([{ role: "user", content: "b" }]);
	});

	it("appending nothing changes nothing", async () => {
		await history().append(1, []);

		expect(await history().load(1)).toEqual([]);
	});

	it("keeps the order of one append call", async () => {
		const messages = Array.from({ length: 50 }, (_, index) => ({
			role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
			content: String(index),
		}));

		await history().append(1, messages);

		expect(await history().load(1)).toEqual(messages);
	});
});
