import {
	Inject,
	Logger,
	Module,
	type OnApplicationBootstrap,
	type OnApplicationShutdown,
} from "@nestjs/common";
import type { Bot } from "grammy";
import { createChatHandlers } from "../chat/chat-handlers.js";
import {
	CHAT_SERVICE,
	type ChatService,
	createChatService,
} from "../chat/chat-service.js";
import {
	createInMemoryHistory,
	HISTORY_STORE,
	type HistoryStore,
} from "../chat/history.js";
import { createAnthropicMessages } from "../claude/anthropic-client.js";
import {
	CLAUDE_CLIENT,
	type ClaudeClient,
	createClaudeClient,
} from "../claude/claude-client.js";
import { APP_CONFIG } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { BALANCE_CHECK, type BalanceCheck, noBalances } from "./access.js";
import { createBot } from "./create-bot.js";
import { describeError } from "./describe-error.js";
import { createInMemoryRateLimiter, type RateLimiter } from "./rate-limit.js";

export const BOT = Symbol("BOT");
export const RATE_LIMITER = Symbol("RATE_LIMITER");

const RATE_LIMIT = { limit: 10, windowMs: 60_000 };
const CLAUDE_REQUEST = { timeoutMs: 60_000, maxRetries: 2 };

class BotLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
	private readonly logger = new Logger(BotLifecycle.name);

	constructor(@Inject(BOT) private readonly bot: Bot) {}

	onApplicationBootstrap(): void {
		this.bot.start().catch((error: unknown) => {
			this.logger.error("Long polling stopped", {
				error: describeError(error),
			});
		});
	}

	async onApplicationShutdown(): Promise<void> {
		await this.bot.stop();
	}
}

@Module({
	providers: [
		{ provide: BALANCE_CHECK, useValue: noBalances },
		{
			provide: RATE_LIMITER,
			useFactory: (): RateLimiter =>
				createInMemoryRateLimiter({ ...RATE_LIMIT, now: Date.now }),
		},
		{ provide: HISTORY_STORE, useFactory: createInMemoryHistory },
		{
			provide: CLAUDE_CLIENT,
			inject: [APP_CONFIG],
			useFactory: (config: AppConfig): ClaudeClient =>
				createClaudeClient({
					messages: createAnthropicMessages({
						apiKey: config.anthropicApiKey,
						...CLAUDE_REQUEST,
					}),
					model: config.claudeModel,
					maxOutputTokens: config.maxOutputTokens,
				}),
		},
		{
			provide: CHAT_SERVICE,
			inject: [APP_CONFIG, CLAUDE_CLIENT, HISTORY_STORE],
			useFactory: (
				config: AppConfig,
				claude: ClaudeClient,
				history: HistoryStore,
			): ChatService =>
				createChatService({
					claude,
					history,
					systemPrompt: config.systemPrompt,
					maxInputChars: config.maxInputChars,
					historyMaxMessages: config.historyMaxMessages,
				}),
		},
		{
			provide: BOT,
			inject: [APP_CONFIG, BALANCE_CHECK, RATE_LIMITER, CHAT_SERVICE],
			useFactory: (
				config: AppConfig,
				balances: BalanceCheck,
				rateLimiter: RateLimiter,
				chat: ChatService,
			): Bot =>
				createBot({
					token: config.telegramBotToken,
					ownerIds: config.ownerTelegramIds,
					balances,
					rateLimiter,
					logger: new Logger("Bot"),
					handlers: [createChatHandlers({ chat })],
				}),
		},
		BotLifecycle,
	],
})
export class BotModule {}
