import { z } from "zod";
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

const envSchema = z.object({
	PORT: port,
	TELEGRAM_BOT_TOKEN: z.string().min(1),
	ANTHROPIC_API_KEY: z.string().min(1),
	DATABASE_URL: z.string().min(1),
	REDIS_URL: z.string().min(1),
	OWNER_TELEGRAM_IDS: ownerIds,
	CLAUDE_MODEL: z.string().min(1).default("claude-sonnet-5-5"),
	CLAUDE_MAX_OUTPUT_TOKENS: positiveInt(4000),
	MAX_INPUT_CHARS: positiveInt(4000),
	HISTORY_MAX_MESSAGES: positiveInt(20),
	PRICE_INPUT_CREDITS_PER_MTOK: nonNegativeInt(2_000_000),
	PRICE_OUTPUT_CREDITS_PER_MTOK: nonNegativeInt(10_000_000),
	PRICE_CACHE_WRITE_CREDITS_PER_MTOK: nonNegativeInt(2_500_000),
	PRICE_CACHE_READ_CREDITS_PER_MTOK: nonNegativeInt(200_000),
	MARGIN_PERCENT: nonNegativeInt(50),
	RATE_LIMIT_MESSAGES: positiveInt(10),
	RATE_LIMIT_WINDOW_SECONDS: positiveInt(60),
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
	readonly anthropicApiKey: string;
	readonly databaseUrl: string;
	readonly redisUrl: string;
	readonly ownerTelegramIds: readonly number[];
	readonly claudeModel: string;
	readonly maxOutputTokens: number;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
	readonly systemPrompt: string;
	readonly rates: Rates;
	readonly marginPercent: number;
	readonly rateLimit: { readonly limit: number; readonly windowMs: number };
};

export const parseEnv = (
	env: Record<string, string | undefined>,
): AppConfig => {
	const result = envSchema.safeParse(env);
	if (!result.success) {
		const problems = result.error.issues.map(
			(issue) => `${String(issue.path[0])}: ${issue.message}`,
		);
		throw new Error(`Invalid environment:\n${problems.join("\n")}`);
	}
	return {
		port: result.data.PORT,
		telegramBotToken: result.data.TELEGRAM_BOT_TOKEN,
		anthropicApiKey: result.data.ANTHROPIC_API_KEY,
		databaseUrl: result.data.DATABASE_URL,
		redisUrl: result.data.REDIS_URL,
		ownerTelegramIds: result.data.OWNER_TELEGRAM_IDS,
		claudeModel: result.data.CLAUDE_MODEL,
		maxOutputTokens: result.data.CLAUDE_MAX_OUTPUT_TOKENS,
		maxInputChars: result.data.MAX_INPUT_CHARS,
		historyMaxMessages: result.data.HISTORY_MAX_MESSAGES,
		systemPrompt: result.data.SYSTEM_PROMPT,
		rates: {
			inputPerMillion: result.data.PRICE_INPUT_CREDITS_PER_MTOK,
			outputPerMillion: result.data.PRICE_OUTPUT_CREDITS_PER_MTOK,
			cacheWritePerMillion: result.data.PRICE_CACHE_WRITE_CREDITS_PER_MTOK,
			cacheReadPerMillion: result.data.PRICE_CACHE_READ_CREDITS_PER_MTOK,
		},
		marginPercent: result.data.MARGIN_PERCENT,
		rateLimit: {
			limit: result.data.RATE_LIMIT_MESSAGES,
			windowMs: result.data.RATE_LIMIT_WINDOW_SECONDS * 1000,
		},
	};
};
