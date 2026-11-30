import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/config/env.js";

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

	it("defaults the free weekly request limit to 30", () => {
		expect(parseEnv(validEnv).freeWeeklyRequests).toBe(30);
	});

	it("reads the free weekly request limit from FREE_WEEKLY_REQUESTS", () => {
		expect(
			parseEnv({ ...validEnv, FREE_WEEKLY_REQUESTS: "20" }).freeWeeklyRequests,
		).toBe(20);
	});

	it.each(["0", "-1", "abc"])("rejects FREE_WEEKLY_REQUESTS %s", (value) => {
		expect(() =>
			parseEnv({ ...validEnv, FREE_WEEKLY_REQUESTS: value }),
		).toThrowError(/FREE_WEEKLY_REQUESTS/);
	});

	it("treats owners as unlimited by default", () => {
		expect(parseEnv(validEnv).ownersUnlimited).toBe(true);
	});

	it.each([
		["true", true],
		["false", false],
	])("reads OWNERS_UNLIMITED=%s", (value, expected) => {
		expect(
			parseEnv({ ...validEnv, OWNERS_UNLIMITED: value }).ownersUnlimited,
		).toBe(expected);
	});

	it.each(["yes", "1", "TRUE", ""])("rejects OWNERS_UNLIMITED=%s", (value) => {
		expect(() =>
			parseEnv({ ...validEnv, OWNERS_UNLIMITED: value }),
		).toThrowError(/OWNERS_UNLIMITED/);
	});

	it("fails fast and names every missing required variable", () => {
		expect(() => parseEnv({})).toThrowError(
			/TELEGRAM_BOT_TOKEN[\s\S]*DATABASE_URL[\s\S]*REDIS_URL[\s\S]*OWNER_TELEGRAM_IDS/,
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
		const { TELEGRAM_BOT_TOKEN, DATABASE_URL, ...rest } = validEnv;

		expect(() => parseEnv(rest)).toThrowError(
			/^Invalid environment:\nTELEGRAM_BOT_TOKEN: [^\n]+\nDATABASE_URL: [^\n]+$/,
		);
	});

	it("uses the API key as the Claude credential", () => {
		expect(parseEnv(validEnv).claudeAuth).toEqual({
			kind: "api-key",
			apiKey: "sk-test",
		});
	});

	it("requires a Claude credential", () => {
		const { ANTHROPIC_API_KEY, ...rest } = validEnv;

		expect(() => parseEnv(rest)).toThrowError(
			/^Invalid environment:\nANTHROPIC_API_KEY: [^\n]+$/,
		);
	});

	it("uses the subscription token on the Telegram test environment", () => {
		const { ANTHROPIC_API_KEY, ...rest } = validEnv;

		expect(
			parseEnv({
				...rest,
				TELEGRAM_ENVIRONMENT: "test",
				CLAUDE_CODE_OAUTH_TOKEN: "oauth-1",
			}).claudeAuth,
		).toEqual({ kind: "subscription-token", token: "oauth-1" });
	});

	it("prefers the subscription token over the API key when both are set", () => {
		expect(
			parseEnv({
				...validEnv,
				TELEGRAM_ENVIRONMENT: "test",
				CLAUDE_CODE_OAUTH_TOKEN: "oauth-1",
			}).claudeAuth,
		).toEqual({ kind: "subscription-token", token: "oauth-1" });
	});

	it("uses the subscription token on any Telegram environment", () => {
		expect(
			parseEnv({ ...validEnv, CLAUDE_CODE_OAUTH_TOKEN: "oauth-1" }).claudeAuth,
		).toEqual({ kind: "subscription-token", token: "oauth-1" });
	});

	it("defaults the chat settings", () => {
		const config = parseEnv(validEnv);

		expect(config.paidModel).toBe("claude-sonnet-5-5");
		expect(config.freeModel).toBe("claude-haiku-5-5");
		expect(config.maxOutputTokens).toBe(4000);
		expect(config.maxInputChars).toBe(4000);
		expect(config.historyMaxMessages).toBe(20);
		expect(config.freeHistoryMaxMessages).toBe(3);
		expect(config.systemPrompt).toBe(
			"You are a helpful assistant. Answer in plain text without markdown.",
		);
	});

	it("reads the chat settings from the environment", () => {
		const config = parseEnv({
			...validEnv,
			PAID_MODEL: "paid-model",
			FREE_MODEL: "free-model",
			FREE_HISTORY_MAX_MESSAGES: "2",
			CLAUDE_MAX_OUTPUT_TOKENS: "500",
			MAX_INPUT_CHARS: "100",
			HISTORY_MAX_MESSAGES: "4",
			SYSTEM_PROMPT: "Be brief.",
		});

		expect(config.paidModel).toBe("paid-model");
		expect(config.freeModel).toBe("free-model");
		expect(config.freeHistoryMaxMessages).toBe(2);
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
		["PAID_MODEL", ""],
		["FREE_MODEL", ""],
		["FREE_HISTORY_MAX_MESSAGES", "0"],
		["SYSTEM_PROMPT", ""],
	])("rejects %s=%s", (name, value) => {
		expect(() => parseEnv({ ...validEnv, [name]: value })).toThrowError(
			new RegExp(name),
		);
	});

	it("defaults to the Sonnet 5.5 and Haiku 5.5 list prices with a 200 percent top-up margin", () => {
		const config = parseEnv(validEnv);

		expect(config.paidRates).toEqual({
			inputPerMillion: 2_000_000,
			outputPerMillion: 10_000_000,
			cacheWritePerMillion: 2_500_000,
			cacheReadPerMillion: 100_000,
		});
		expect(config.freeRates).toEqual({
			inputPerMillion: 100_000,
			outputPerMillion: 500_000,
			cacheWritePerMillion: 125_000,
			cacheReadPerMillion: 10_000,
		});
		expect(config.marginPercent).toBe(200);
	});

	it("reads both models' rates and the margin from the environment, allowing zero", () => {
		const config = parseEnv({
			...validEnv,
			PAID_PRICE_INPUT_CREDITS_PER_MTOK: "11",
			PAID_PRICE_OUTPUT_CREDITS_PER_MTOK: "22",
			PAID_PRICE_CACHE_WRITE_CREDITS_PER_MTOK: "33",
			PAID_PRICE_CACHE_READ_CREDITS_PER_MTOK: "0",
			FREE_PRICE_INPUT_CREDITS_PER_MTOK: "44",
			FREE_PRICE_OUTPUT_CREDITS_PER_MTOK: "55",
			FREE_PRICE_CACHE_WRITE_CREDITS_PER_MTOK: "66",
			FREE_PRICE_CACHE_READ_CREDITS_PER_MTOK: "77",
			MARGIN_PERCENT: "0",
		});

		expect(config.paidRates).toEqual({
			inputPerMillion: 11,
			outputPerMillion: 22,
			cacheWritePerMillion: 33,
			cacheReadPerMillion: 0,
		});
		expect(config.freeRates).toEqual({
			inputPerMillion: 44,
			outputPerMillion: 55,
			cacheWritePerMillion: 66,
			cacheReadPerMillion: 77,
		});
		expect(config.marginPercent).toBe(0);
	});

	it.each(
		["PAID_PRICE", "FREE_PRICE"]
			.flatMap((prefix) =>
				["INPUT", "OUTPUT", "CACHE_WRITE", "CACHE_READ"].map(
					(kind) => `${prefix}_${kind}_CREDITS_PER_MTOK`,
				),
			)
			.concat("MARGIN_PERCENT"),
	)("rejects a negative or fractional %s", (name) => {
		expect(() => parseEnv({ ...validEnv, [name]: "-1" })).toThrowError(name);
		expect(() => parseEnv({ ...validEnv, [name]: "1.5" })).toThrowError(name);
		expect(() => parseEnv({ ...validEnv, [name]: "1e3" })).toThrowError(name);
		expect(() => parseEnv({ ...validEnv, [name]: "0x10" })).toThrowError(name);
	});

	it("defaults the rate limit to 10 messages per 60 seconds", () => {
		const config = parseEnv(validEnv);

		expect(config.rateLimit).toEqual({ limit: 10, windowMs: 60_000 });
	});

	it("reads the rate limit from the environment", () => {
		const config = parseEnv({
			...validEnv,
			RATE_LIMIT_MESSAGES: "3",
			RATE_LIMIT_WINDOW_SECONDS: "5",
		});

		expect(config.rateLimit).toEqual({ limit: 3, windowMs: 5000 });
	});

	it("derives credits per Star from the Star value and the margin", () => {
		expect(parseEnv(validEnv).creditsPerStar).toBe(4_333);
		expect(
			parseEnv({
				...validEnv,
				STAR_VALUE_MICRO_USD: "20000",
				MARGIN_PERCENT: "100",
			}).creditsPerStar,
		).toBe(10_000);
	});

	it("defaults to top-ups of 230, 770 and 1900 Stars, priced with the margin", () => {
		expect(parseEnv(validEnv).packs).toEqual([
			{ stars: 230, credits: 996_590n },
			{ stars: 770, credits: 3_336_410n },
			{ stars: 1_900, credits: 8_232_700n },
		]);
	});

	it("reads top-ups as Star amounts and gives each stars x creditsPerStar credits", () => {
		const config = parseEnv({
			...validEnv,
			STARS_PACKS: "50, 500",
			STAR_VALUE_MICRO_USD: "12000",
			MARGIN_PERCENT: "100",
		});

		expect(config.packs).toEqual([
			{ stars: 50, credits: 300_000n },
			{ stars: 500, credits: 3_000_000n },
		]);
	});

	it.each([
		"",
		"0",
		"-1",
		"1.5",
		"1e2",
		"100,",
		"100;200",
		"100,100",
		"100:5000",
		"abc",
	])("rejects STARS_PACKS %j", (value) => {
		expect(() => parseEnv({ ...validEnv, STARS_PACKS: value })).toThrowError(
			/STARS_PACKS/,
		);
	});

	it("names the problem when a top-up amount appears twice", () => {
		expect(() =>
			parseEnv({ ...validEnv, STARS_PACKS: "100,100" }),
		).toThrowError(/STARS_PACKS: duplicate Stars price/);
	});

	it("rejects a top-up above what Telegram and the database can hold", () => {
		expect(() =>
			parseEnv({ ...validEnv, STARS_PACKS: "2147483648" }),
		).toThrowError(/STARS_PACKS/);
	});

	it("accepts the largest top-up Telegram allows", () => {
		expect(
			parseEnv({ ...validEnv, STARS_PACKS: "2147483647" }).packs[0]?.stars,
		).toBe(2_147_483_647);
	});

	it.each(["0", "-1", "1.5", "abc"])(
		"rejects STAR_VALUE_MICRO_USD %s",
		(value) => {
			expect(() =>
				parseEnv({ ...validEnv, STAR_VALUE_MICRO_USD: value }),
			).toThrowError(/STAR_VALUE_MICRO_USD/);
		},
	);

	it("rejects a margin so large that a Star would give less than one credit", () => {
		expect(() =>
			parseEnv({
				...validEnv,
				STAR_VALUE_MICRO_USD: "1",
				MARGIN_PERCENT: "200",
			}),
		).toThrowError(/MARGIN_PERCENT: leaves less than one credit per Star/);
	});

	it("accepts a margin that leaves exactly one credit per Star", () => {
		expect(
			parseEnv({
				...validEnv,
				STAR_VALUE_MICRO_USD: "3",
				MARGIN_PERCENT: "200",
			}).creditsPerStar,
		).toBe(1);
	});

	it("has placeholder support and terms texts that the owner can override", () => {
		const defaults = parseEnv(validEnv);
		expect(defaults.paySupportText).toMatch(/./);
		expect(defaults.termsText).toBe(
			"Every week you get some free requests. After that, answers are paid from a balance that you top up with Telegram Stars, and each answer costs what it really costs to produce, so short answers cost little. Stars in your balance are non-transferable and are not refunded automatically. Send /paysupport for payment problems.",
		);

		const custom = parseEnv({
			...validEnv,
			PAYSUPPORT_TEXT: "write to @owner",
			TERMS_TEXT: "no refunds here",
		});
		expect(custom.paySupportText).toBe("write to @owner");
		expect(custom.termsText).toBe("no refunds here");
		expect(() => parseEnv({ ...validEnv, TERMS_TEXT: "" })).toThrowError(
			/TERMS_TEXT/,
		);
		expect(() => parseEnv({ ...validEnv, PAYSUPPORT_TEXT: "" })).toThrowError(
			/PAYSUPPORT_TEXT/,
		);
	});

	it("talks to the production Telegram environment unless told otherwise", () => {
		expect(parseEnv(validEnv).telegramEnvironment).toBe("prod");
		expect(
			parseEnv({ ...validEnv, TELEGRAM_ENVIRONMENT: "test" })
				.telegramEnvironment,
		).toBe("test");
		expect(() =>
			parseEnv({ ...validEnv, TELEGRAM_ENVIRONMENT: "staging" }),
		).toThrowError(/TELEGRAM_ENVIRONMENT/);
	});
});
