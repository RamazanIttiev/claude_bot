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
	it("defaults the HTTP port to 3000", () => {
		expect(parseEnv(validEnv).port).toBe(3000);
	});

	it("reads the HTTP port from PORT", () => {
		expect(parseEnv({ ...validEnv, PORT: "8080" }).port).toBe(8080);
	});

	it.each(["abc", "-1", "65536", "80.5", "0x10"])("rejects PORT %s", (port) => {
		expect(() => parseEnv({ ...validEnv, PORT: port })).toThrowError(/PORT/);
	});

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

	it("defaults the chat settings", () => {
		const config = parseEnv(validEnv);

		expect(config.claudeModel).toBe("claude-sonnet-5-5");
		expect(config.maxOutputTokens).toBe(1000);
		expect(config.maxInputChars).toBe(4000);
		expect(config.historyMaxMessages).toBe(20);
		expect(config.systemPrompt).toBe(
			"You are a helpful assistant. Answer in plain text without markdown.",
		);
	});

	it("reads the chat settings from the environment", () => {
		const config = parseEnv({
			...validEnv,
			CLAUDE_MODEL: "claude-haiku-5-5",
			CLAUDE_MAX_OUTPUT_TOKENS: "500",
			MAX_INPUT_CHARS: "100",
			HISTORY_MAX_MESSAGES: "4",
			SYSTEM_PROMPT: "Be brief.",
		});

		expect(config.claudeModel).toBe("claude-haiku-5-5");
		expect(config.maxOutputTokens).toBe(500);
		expect(config.maxInputChars).toBe(100);
		expect(config.historyMaxMessages).toBe(4);
		expect(config.systemPrompt).toBe("Be brief.");
	});

	it.each([
		["CLAUDE_MAX_OUTPUT_TOKENS", "0"],
		["CLAUDE_MAX_OUTPUT_TOKENS", "x"],
		["MAX_INPUT_CHARS", "0"],
		["MAX_INPUT_CHARS", " 5"],
		["MAX_INPUT_CHARS", "5 "],
		["HISTORY_MAX_MESSAGES", "0"],
		["CLAUDE_MODEL", ""],
		["SYSTEM_PROMPT", ""],
	])("rejects %s=%s", (name, value) => {
		expect(() => parseEnv({ ...validEnv, [name]: value })).toThrowError(
			new RegExp(name),
		);
	});
});
