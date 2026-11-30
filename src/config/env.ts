import { z } from "zod";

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

const envSchema = z.object({
	PORT: port,
	TELEGRAM_BOT_TOKEN: z.string().min(1),
	ANTHROPIC_API_KEY: z.string().min(1),
	DATABASE_URL: z.string().min(1),
	REDIS_URL: z.string().min(1),
	OWNER_TELEGRAM_IDS: ownerIds,
});

export type AppConfig = {
	readonly port: number;
	readonly telegramBotToken: string;
	readonly anthropicApiKey: string;
	readonly databaseUrl: string;
	readonly redisUrl: string;
	readonly ownerTelegramIds: readonly number[];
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
	};
};
