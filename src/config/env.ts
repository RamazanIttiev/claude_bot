import { z } from "zod";
import type { ClaudeAuth } from "../claude/create-messages.js";
import type { Rates } from "../credits/pricing.js";

const ownerIds = z
	.string()
	.min(1)
	.transform((value) => value.split(",").map((id) => id.trim()))
	.pipe(z.array(z.string().regex(/^\d+$/)).min(1))
	.transform((ids) => ids.map(Number));

const port = z
	.string()
	.regex(/^\d+$/)
	.transform(Number)
	.pipe(z.number().int().max(65535))
	.default(3000);

const positiveInt = (fallback: number) =>
	z
		.string()
		.regex(/^\d+$/)
		.transform(Number)
		.pipe(z.number().int().positive())
		.default(fallback);

const nonNegativeInt = (fallback: number) =>
	z
		.string()
		.regex(/^\d+$/)
		.transform(Number)
		.pipe(z.number().int().nonnegative())
		.default(fallback);

const MAX_STARS = 2_147_483_647;
const MAX_CREDITS = 9_223_372_036_854_775_807n;

export type Pack = { readonly stars: number; readonly credits: bigint };

const digits = z.string().regex(/^\d+$/);

const pack = z
	.string()
	.transform((entry) => entry.split(":"))
	.pipe(z.tuple([digits, digits]))
	.transform(
		([stars, credits]): Pack => ({
			stars: Number(stars),
			credits: BigInt(credits),
		}),
	)
	.pipe(
		z.object({
			stars: z.number().int().positive().max(MAX_STARS),
			credits: z.bigint().positive().max(MAX_CREDITS),
		}),
	);

const packs = z
	.string()
	.transform((value) => value.split(",").map((entry) => entry.trim()))
	.pipe(z.array(pack).min(1))
	.refine(
		(list) => new Set(list.map((entry) => entry.stars)).size === list.length,
		"duplicate Stars price",
	)
	.default([{ stars: 1, credits: 10_000n }]);

const envSchema = z.object({
	PORT: port,
	TELEGRAM_BOT_TOKEN: z.string().min(1),
	ANTHROPIC_API_KEY: z.string().min(1).optional(),
	CLAUDE_CODE_OAUTH_TOKEN: z.string().min(1).optional(),
	DATABASE_URL: z.string().min(1),
	REDIS_URL: z.string().min(1),
	OWNER_TELEGRAM_IDS: ownerIds,
	OWNERS_UNLIMITED: z
		.enum(["true", "false"])
		.transform((value) => value === "true")
		.default(true),
	PAID_MODEL: z.string().min(1).default("claude-sonnet-5-5"),
	FREE_MODEL: z.string().min(1).default("claude-haiku-5-5"),
	CLAUDE_MAX_OUTPUT_TOKENS: positiveInt(4000),
	MAX_INPUT_CHARS: positiveInt(4000),
	HISTORY_MAX_MESSAGES: positiveInt(20),
	FREE_HISTORY_MAX_MESSAGES: positiveInt(3),
	PAID_PRICE_INPUT_CREDITS_PER_MTOK: nonNegativeInt(2_000_000),
	PAID_PRICE_OUTPUT_CREDITS_PER_MTOK: nonNegativeInt(10_000_000),
	PAID_PRICE_CACHE_WRITE_CREDITS_PER_MTOK: nonNegativeInt(2_500_000),
	PAID_PRICE_CACHE_READ_CREDITS_PER_MTOK: nonNegativeInt(100_000),
	FREE_PRICE_INPUT_CREDITS_PER_MTOK: nonNegativeInt(100_000),
	FREE_PRICE_OUTPUT_CREDITS_PER_MTOK: nonNegativeInt(500_000),
	FREE_PRICE_CACHE_WRITE_CREDITS_PER_MTOK: nonNegativeInt(125_000),
	FREE_PRICE_CACHE_READ_CREDITS_PER_MTOK: nonNegativeInt(10_000),
	MARGIN_PERCENT: nonNegativeInt(200),
	FREE_WEEKLY_REQUESTS: positiveInt(30),
	RATE_LIMIT_MESSAGES: positiveInt(10),
	RATE_LIMIT_WINDOW_SECONDS: positiveInt(60),
	TELEGRAM_ENVIRONMENT: z.enum(["prod", "test"]).default("prod"),
	STARS_PACKS: packs,
	PAYSUPPORT_TEXT: z
		.string()
		.min(1)
		.default(
			"Payment problems: this bot cannot refund automatically yet. Please contact the bot owner and include the payment id shown after your purchase.",
		),
	TERMS_TEXT: z
		.string()
		.min(1)
		.default(
			"Credits are bought with Telegram Stars and spent on AI replies. Credits are non-transferable. Send /paysupport for payment problems.",
		),
	SYSTEM_PROMPT: z
		.string()
		.min(1)
		.default(
			"You are a helpful assistant. Answer in plain text without markdown.",
		),
});

export type AppConfig = {
	readonly port: number;
	readonly telegramBotToken: string;
	readonly claudeAuth: ClaudeAuth;
	readonly databaseUrl: string;
	readonly redisUrl: string;
	readonly ownerTelegramIds: readonly number[];
	readonly ownersUnlimited: boolean;
	readonly paidModel: string;
	readonly freeModel: string;
	readonly maxOutputTokens: number;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
	readonly freeHistoryMaxMessages: number;
	readonly systemPrompt: string;
	readonly paidRates: Rates;
	readonly freeRates: Rates;
	readonly marginPercent: number;
	readonly telegramEnvironment: "prod" | "test";
	readonly packs: readonly Pack[];
	readonly paySupportText: string;
	readonly termsText: string;
	readonly freeWeeklyRequests: number;
	readonly rateLimit: { readonly limit: number; readonly windowMs: number };
};

const invalid = (problems: readonly string[]): Error =>
	new Error(`Invalid environment:\n${problems.join("\n")}`);

const resolveClaudeAuth = (data: z.infer<typeof envSchema>): ClaudeAuth => {
	if (data.CLAUDE_CODE_OAUTH_TOKEN !== undefined)
		return { kind: "subscription-token", token: data.CLAUDE_CODE_OAUTH_TOKEN };
	if (data.ANTHROPIC_API_KEY === undefined)
		throw invalid(["ANTHROPIC_API_KEY: required"]);
	return { kind: "api-key", apiKey: data.ANTHROPIC_API_KEY };
};

export const parseEnv = (
	env: Record<string, string | undefined>,
): AppConfig => {
	const result = envSchema.safeParse(env);
	if (!result.success) {
		const problems = result.error.issues.map(
			(issue) => `${String(issue.path[0])}: ${issue.message}`,
		);
		throw invalid(problems);
	}
	return {
		port: result.data.PORT,
		telegramBotToken: result.data.TELEGRAM_BOT_TOKEN,
		claudeAuth: resolveClaudeAuth(result.data),
		databaseUrl: result.data.DATABASE_URL,
		redisUrl: result.data.REDIS_URL,
		ownerTelegramIds: result.data.OWNER_TELEGRAM_IDS,
		ownersUnlimited: result.data.OWNERS_UNLIMITED,
		paidModel: result.data.PAID_MODEL,
		freeModel: result.data.FREE_MODEL,
		maxOutputTokens: result.data.CLAUDE_MAX_OUTPUT_TOKENS,
		maxInputChars: result.data.MAX_INPUT_CHARS,
		historyMaxMessages: result.data.HISTORY_MAX_MESSAGES,
		freeHistoryMaxMessages: result.data.FREE_HISTORY_MAX_MESSAGES,
		systemPrompt: result.data.SYSTEM_PROMPT,
		paidRates: {
			inputPerMillion: result.data.PAID_PRICE_INPUT_CREDITS_PER_MTOK,
			outputPerMillion: result.data.PAID_PRICE_OUTPUT_CREDITS_PER_MTOK,
			cacheWritePerMillion: result.data.PAID_PRICE_CACHE_WRITE_CREDITS_PER_MTOK,
			cacheReadPerMillion: result.data.PAID_PRICE_CACHE_READ_CREDITS_PER_MTOK,
		},
		freeRates: {
			inputPerMillion: result.data.FREE_PRICE_INPUT_CREDITS_PER_MTOK,
			outputPerMillion: result.data.FREE_PRICE_OUTPUT_CREDITS_PER_MTOK,
			cacheWritePerMillion: result.data.FREE_PRICE_CACHE_WRITE_CREDITS_PER_MTOK,
			cacheReadPerMillion: result.data.FREE_PRICE_CACHE_READ_CREDITS_PER_MTOK,
		},
		marginPercent: result.data.MARGIN_PERCENT,
		telegramEnvironment: result.data.TELEGRAM_ENVIRONMENT,
		packs: result.data.STARS_PACKS,
		paySupportText: result.data.PAYSUPPORT_TEXT,
		termsText: result.data.TERMS_TEXT,
		freeWeeklyRequests: result.data.FREE_WEEKLY_REQUESTS,
		rateLimit: {
			limit: result.data.RATE_LIMIT_MESSAGES,
			windowMs: result.data.RATE_LIMIT_WINDOW_SECONDS * 1000,
		},
	};
};
