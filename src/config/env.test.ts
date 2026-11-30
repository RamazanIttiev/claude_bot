import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

const validEnv = {
	TELEGRAM_BOT_TOKEN: "123:abc",
	ANTHROPIC_API_KEY: "sk-test",
	DATABASE_URL: "postgres://bot:bot@localhost:5432/bot",
	REDIS_URL: "redis://localhost:6379",
	OWNER_TELEGRAM_IDS: "111,222",
};

describe("parseEnv", () => {
	it("returns typed config from a valid environment", () => {
		const config = parseEnv(validEnv);

		expect(config.ownerTelegramIds).toEqual([111, 222]);
		expect(config.databaseUrl).toBe(validEnv.DATABASE_URL);
	});

	it("fails fast and names every missing required variable", () => {
		expect(() => parseEnv({})).toThrowError(
			/TELEGRAM_BOT_TOKEN[\s\S]*ANTHROPIC_API_KEY[\s\S]*DATABASE_URL[\s\S]*REDIS_URL[\s\S]*OWNER_TELEGRAM_IDS/,
		);
	});

	it("rejects owner ids that are not integers", () => {
		expect(() =>
			parseEnv({ ...validEnv, OWNER_TELEGRAM_IDS: "111,abc" }),
		).toThrowError(/OWNER_TELEGRAM_IDS/);
	});

	it("accepts owner ids separated by comma and spaces", () => {
		expect(
			parseEnv({ ...validEnv, OWNER_TELEGRAM_IDS: "111, 222" })
				.ownerTelegramIds,
		).toEqual([111, 222]);
	});

	it.each(["x111", "111x"])(
		"rejects owner id %s with stray characters",
		(ownerId) => {
			expect(() =>
				parseEnv({ ...validEnv, OWNER_TELEGRAM_IDS: ownerId }),
			).toThrowError(/OWNER_TELEGRAM_IDS/);
		},
	);

	it("reports one problem per line with the variable name first", () => {
		const { TELEGRAM_BOT_TOKEN, ANTHROPIC_API_KEY, ...rest } = validEnv;

		expect(() => parseEnv(rest)).toThrowError(
			/^Invalid environment:\nTELEGRAM_BOT_TOKEN: [^\n]+\nANTHROPIC_API_KEY: [^\n]+$/,
		);
	});
});
