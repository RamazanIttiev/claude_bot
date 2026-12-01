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
			PAID_MODEL: "claude-haiku-5-5",
			FREE_MODEL: "claude-sonnet-5-5",
			FREE_HISTORY_MAX_MESSAGES: "2",
			CLAUDE_MAX_OUTPUT_TOKENS: "500",
			MAX_INPUT_CHARS: "100",
			HISTORY_MAX_MESSAGES: "4",
			SYSTEM_PROMPT: "Be brief.",
		});

		expect(config.paidModel).toBe("claude-haiku-5-5");
		expect(config.freeModel).toBe("claude-sonnet-5-5");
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

	it("prices the default models at their fixed credit rates", () => {
		const config = parseEnv(validEnv);

		expect(config.paidRates).toEqual({
			inputPerMillion: 20_000,
			outputPerMillion: 100_000,
			cacheWritePerMillion: 25_000,
			cacheReadPerMillion: 1_000,
		});
		expect(config.freeRates).toEqual({
			inputPerMillion: 1_000,
			outputPerMillion: 5_000,
			cacheWritePerMillion: 1_250,
			cacheReadPerMillion: 100,
		});
	});

	it("takes each tier's rates from the model configured for it", () => {
		const config = parseEnv({
			...validEnv,
			PAID_MODEL: "claude-haiku-5-5",
			FREE_MODEL: "claude-sonnet-5-5",
		});

		expect(config.paidRates.inputPerMillion).toBe(1_000);
		expect(config.freeRates.inputPerMillion).toBe(20_000);
	});

	it.each(["PAID_MODEL", "FREE_MODEL"])(
		"refuses to start when %s has no credit rates",
		(name) => {
			expect(() =>
				parseEnv({ ...validEnv, [name]: "claude-unknown" }),
			).toThrowError(new RegExp(`${name}: no credit rates for this model`));
		},
	);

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

	it("prices packs from the credits per Star in the environment", () => {
		expect(
			parseEnv({
				...validEnv,
				CREDITS_PER_STAR: "50",
				CREDITS_PACKS: "5000",
			}).packs,
		).toEqual([{ stars: 100, credits: 5_000n }]);
	});

	it.each(["", "0", "-1", "1.5", "abc", "9007199254740992"])(
		"rejects CREDITS_PER_STAR %j",
		(value) => {
			expect(() =>
				parseEnv({ ...validEnv, CREDITS_PER_STAR: value }),
			).toThrowError(/CREDITS_PER_STAR/);
		},
	);

	it("defaults to packs of 5,000, 10,000 and 25,000 credits with nice Star prices", () => {
		expect(parseEnv(validEnv).packs).toEqual([
			{ stars: 120, credits: 5_000n },
			{ stars: 230, credits: 10_000n },
			{ stars: 580, credits: 25_000n },
		]);
	});

	it("reads packs as credit amounts and prices them from credits per Star", () => {
		const config = parseEnv({
			...validEnv,
			CREDITS_PACKS: "1000, 2000",
			CREDITS_PER_STAR: "10",
		});

		expect(config.packs).toEqual([
			{ stars: 100, credits: 1_000n },
			{ stars: 200, credits: 2_000n },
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
		"9007199254740992",
	])("rejects CREDITS_PACKS %j", (value) => {
		expect(() => parseEnv({ ...validEnv, CREDITS_PACKS: value })).toThrowError(
			/CREDITS_PACKS/,
		);
	});

	it("names the problem when a pack amount appears twice", () => {
		expect(() =>
			parseEnv({ ...validEnv, CREDITS_PACKS: "100,100" }),
		).toThrowError(/CREDITS_PACKS: duplicate credits amount/);
	});

	it("rejects a pack whose Star price is above what Telegram and the database can hold", () => {
		expect(() =>
			parseEnv({
				...validEnv,
				CREDITS_PER_STAR: "1",
				CREDITS_PACKS: "2200000000",
			}),
		).toThrowError(/CREDITS_PACKS: Star price too large/);
	});

	it("rejects the list when only one pack's Star price is too large", () => {
		expect(() =>
			parseEnv({
				...validEnv,
				CREDITS_PER_STAR: "1",
				CREDITS_PACKS: "100,2200000000",
			}),
		).toThrowError(/CREDITS_PACKS: Star price too large/);
	});

	it("accepts the largest pack Telegram allows", () => {
		expect(
			parseEnv({
				...validEnv,
				CREDITS_PER_STAR: "1",
				CREDITS_PACKS: "2147483647",
			}).packs[0]?.stars,
		).toBe(2_100_000_000);
	});

	it("accepts the largest credit amount a bigint-safe number holds", () => {
		expect(
			parseEnv({
				...validEnv,
				CREDITS_PER_STAR: "9007199254740991",
				CREDITS_PACKS: "9007199254740991",
			}).packs[0]?.credits,
		).toBe(9_007_199_254_740_991n);
	});

	it("has placeholder support and terms texts that the owner can override", () => {
		const defaults = parseEnv(validEnv);
		expect(defaults.paySupportText).toMatch(/./);
		expect(defaults.termsText).toBe(
			"Every week you get some free requests. After that, answers are paid from a balance that you top up with Telegram Stars, and each answer costs what it really costs to produce, so short answers cost little. Credits in your balance are non-transferable and are not refunded automatically. Send /paysupport for payment problems.",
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
