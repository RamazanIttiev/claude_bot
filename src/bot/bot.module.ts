import {
	Inject,
	Logger,
	Module,
	type OnApplicationBootstrap,
	type OnApplicationShutdown,
} from "@nestjs/common";
import type { Bot } from "grammy";
import type { DataSource } from "typeorm";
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
import { BILLING, type Billing, createBilling } from "../credits/billing.js";
import { type CreditLedger, createPostgresLedger } from "../credits/ledger.js";
import { DATA_SOURCE, REDIS_CLIENT } from "../infra/infra.module.js";
import { createPaymentHandlers } from "../payments/payment-handlers.js";
import { BALANCE_CHECK, type BalanceCheck } from "./access.js";
import { createBot } from "./create-bot.js";
import { describeError } from "./describe-error.js";
import type { RateLimiter } from "./rate-limit.js";
import {
	createRedisRateLimiter,
	type RedisClient,
} from "./redis-rate-limit.js";

export const BOT = Symbol("BOT");
export const RATE_LIMITER = Symbol("RATE_LIMITER");
const PAYMENT_HANDLERS = Symbol("PAYMENT_HANDLERS");

const RATE_LIMIT_KEY_PREFIX = "ratelimit:";
export const CREDIT_LEDGER = Symbol("CREDIT_LEDGER");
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
		{
			provide: CREDIT_LEDGER,
			inject: [DATA_SOURCE],
			useFactory: (dataSource: DataSource): CreditLedger =>
				createPostgresLedger({ database: dataSource }),
		},
		{
			provide: BILLING,
			inject: [APP_CONFIG, CREDIT_LEDGER],
			useFactory: (config: AppConfig, ledger: CreditLedger): Billing =>
				createBilling({
					ledger,
					model: config.claudeModel,
					rates: config.rates,
					marginPercent: config.marginPercent,
					ownerIds: config.ownerTelegramIds,
				}),
		},
		{ provide: BALANCE_CHECK, useExisting: BILLING },
		{
			provide: RATE_LIMITER,
			inject: [APP_CONFIG, REDIS_CLIENT],
			useFactory: (config: AppConfig, redis: RedisClient): RateLimiter =>
				createRedisRateLimiter({
					client: redis,
					...config.rateLimit,
					prefix: RATE_LIMIT_KEY_PREFIX,
				}),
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
			inject: [APP_CONFIG, CLAUDE_CLIENT, BILLING, HISTORY_STORE],
			useFactory: (
				config: AppConfig,
				claude: ClaudeClient,
				billing: Billing,
				history: HistoryStore,
			): ChatService =>
				createChatService({
					claude,
					billing,
					history,
					systemPrompt: config.systemPrompt,
					maxInputChars: config.maxInputChars,
					historyMaxMessages: config.historyMaxMessages,
				}),
		},
		{
			provide: PAYMENT_HANDLERS,
			inject: [APP_CONFIG, CREDIT_LEDGER],
			useFactory: (config: AppConfig, ledger: CreditLedger) =>
				createPaymentHandlers({
					packs: config.packs,
					ledger,
					logger: new Logger("Payments"),
					paySupportText: config.paySupportText,
					termsText: config.termsText,
				}),
		},
		{
			provide: BOT,
			inject: [
				APP_CONFIG,
				BALANCE_CHECK,
				RATE_LIMITER,
				CHAT_SERVICE,
				PAYMENT_HANDLERS,
			],
			useFactory: (
				config: AppConfig,
				balances: BalanceCheck,
				rateLimiter: RateLimiter,
				chat: ChatService,
				payments: ReturnType<typeof createPaymentHandlers>,
			): Bot =>
				createBot({
					token: config.telegramBotToken,
					ownerIds: config.ownerTelegramIds,
					environment: config.telegramEnvironment,
					balances,
					rateLimiter,
					logger: new Logger("Bot"),
					payments,
					handlers: [createChatHandlers({ chat })],
				}),
		},
		BotLifecycle,
	],
})
export class BotModule {}
