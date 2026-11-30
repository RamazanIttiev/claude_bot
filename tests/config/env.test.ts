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

	it("defaults the free weekly request limit to 50", () => {
		expect(parseEnv(validEnv).freeWeeklyRequests).toBe(50);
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

	it("defaults Premium to 250 Stars and 50 requests a day", () => {
		const config = parseEnv(validEnv);

		expect(config.premiumStars).toBe(250);
		expect(config.premiumDailyRequests).toBe(50);
	});

	it("reads the Premium price and daily limit from the environment", () => {
		const config = parseEnv({
			...validEnv,
			PREMIUM_STARS: "300",
			PREMIUM_DAILY_REQUESTS: "80",
		});

		expect(config.premiumStars).toBe(300);
		expect(config.premiumDailyRequests).toBe(80);
	});

	it.each(["PREMIUM_STARS", "PREMIUM_DAILY_REQUESTS"])(
		"rejects a non-positive %s",
		(name) => {
			expect(() => parseEnv({ ...validEnv, [name]: "0" })).toThrowError(
				new RegExp(name),
			);
		},
	);

	it("rejects a Premium price with trailing characters", () => {
		expect(() =>
			parseEnv({ ...validEnv, PREMIUM_STARS: "250abc" }),
		).toThrowError(/PREMIUM_STARS/);
	});

	it("rejects a Premium price above the Stars maximum", () => {
		expect(() =>
			parseEnv({ ...validEnv, PREMIUM_STARS: "2147483648" }),
		).toThrowError(/PREMIUM_STARS/);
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

		expect(config.claudeModel).toBe("claude-sonnet-5-5");
		expect(config.maxOutputTokens).toBe(4000);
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

	it("defaults to placeholder pricing with a 50 percent margin", () => {
		const config = parseEnv(validEnv);

		expect(config.rates).toEqual({
			inputPerMillion: 2_000_000,
			outputPerMillion: 10_000_000,
			cacheWritePerMillion: 2_500_000,
			cacheReadPerMillion: 200_000,
		});
		expect(config.marginPercent).toBe(50);
	});

	it("reads rates and margin from the environment, allowing zero", () => {
		const config = parseEnv({
			...validEnv,
			PRICE_INPUT_CREDITS_PER_MTOK: "1",
			PRICE_OUTPUT_CREDITS_PER_MTOK: "2",
			PRICE_CACHE_WRITE_CREDITS_PER_MTOK: "3",
			PRICE_CACHE_READ_CREDITS_PER_MTOK: "0",
			MARGIN_PERCENT: "0",
		});

		expect(config.rates).toEqual({
			inputPerMillion: 1,
			outputPerMillion: 2,
			cacheWritePerMillion: 3,
			cacheReadPerMillion: 0,
		});
		expect(config.marginPercent).toBe(0);
	});

	it.each([
		"PRICE_INPUT_CREDITS_PER_MTOK",
		"PRICE_OUTPUT_CREDITS_PER_MTOK",
		"PRICE_CACHE_WRITE_CREDITS_PER_MTOK",
		"PRICE_CACHE_READ_CREDITS_PER_MTOK",
		"MARGIN_PERCENT",
	])("rejects a negative or fractional %s", (name) => {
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

	it("defaults to one credit pack", () => {
		expect(parseEnv(validEnv).packs).toEqual([{ stars: 1, credits: 10_000n }]);
	});

	it("reads credit packs as stars:credits pairs", () => {
		const config = parseEnv({
			...validEnv,
			STARS_PACKS: "50:400000, 500:9007199254740993",
		});

		expect(config.packs).toEqual([
			{ stars: 50, credits: 400_000n },
			{ stars: 500, credits: 9_007_199_254_740_993n },
		]);
	});

	it.each([
		"",
		"100",
		"100:",
		":100",
		"0:100",
		"100:0",
		"-1:5",
		"1.5:5",
		"5:1.5",
		"1e2:5",
		"100:5,",
		"100:5;200:6",
		"100:5,100:6",
	])("rejects STARS_PACKS %j", (value) => {
		expect(() => parseEnv({ ...validEnv, STARS_PACKS: value })).toThrowError(
			/STARS_PACKS/,
		);
	});

	it("rejects a pack above what the database and Telegram can hold", () => {
		expect(() =>
			parseEnv({ ...validEnv, STARS_PACKS: "2147483648:5" }),
		).toThrowError(/STARS_PACKS/);
		expect(() =>
			parseEnv({ ...validEnv, STARS_PACKS: "5:9223372036854775808" }),
		).toThrowError(/STARS_PACKS/);
	});

	it("has placeholder support and terms texts that the owner can override", () => {
		const defaults = parseEnv(validEnv);
		expect(defaults.paySupportText).toMatch(/./);
		expect(defaults.termsText).toMatch(/./);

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
