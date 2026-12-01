import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "./test-database.js";

describe("testDatabaseUrl", () => {
	it("defaults to a dedicated bot_test database", () => {
		expect(testDatabaseUrl({})).toBe(
			"postgres://bot:bot@localhost:5433/bot_test",
		);
	});

	it("uses TEST_DATABASE_URL when its database name ends in _test", () => {
		expect(
			testDatabaseUrl({
				TEST_DATABASE_URL: "postgres://u:p@db:5432/ci_test",
			}),
		).toBe("postgres://u:p@db:5432/ci_test");
	});

	it("refuses a database whose name does not end in _test", () => {
		expect(() =>
			testDatabaseUrl({
				TEST_DATABASE_URL: "postgres://bot:bot@localhost:5433/bot",
			}),
		).toThrow(/must end in _test/);
	});

	it("refuses an unparsable URL", () => {
		expect(() => testDatabaseUrl({ TEST_DATABASE_URL: "nope" })).toThrow(
			/must end in _test/,
		);
	});
});
