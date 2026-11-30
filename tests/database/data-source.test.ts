import { describe, expect, it } from "vitest";
import { createDataSource } from "../../src/database/data-source.js";

describe("createDataSource", () => {
	it("never synchronises the schema; only migrations change it", () => {
		const dataSource = createDataSource({ url: "postgres://x/y" });

		expect(dataSource.options.synchronize).toBe(false);
	});

	it("does not run migrations unless asked to", () => {
		const dataSource = createDataSource({ url: "postgres://x/y" });

		expect(dataSource.options.migrationsRun).toBe(false);
	});

	it("runs migrations at start when asked to", () => {
		const dataSource = createDataSource({
			url: "postgres://x/y",
			migrationsRun: true,
		});

		expect(dataSource.options.migrationsRun).toBe(true);
	});
});
