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
import { HISTORY_STORE, type HistoryStore } from "../chat/history.js";
import { createPostgresHistory } from "../chat/postgres-history.js";
import {
	CLAUDE_CLIENT,
	type ClaudeClient,
	createClaudeClient,
} from "../claude/claude-client.js";
import { createMessages } from "../claude/create-messages.js";
import { APP_CONFIG } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { BILLING, type Billing, createBilling } from "../credits/billing.js";
import { type CreditLedger, createPostgresLedger } from "../credits/ledger.js";
import { DATA_SOURCE, REDIS_CLIENT } from "../infra/infra.module.js";
import { createPaymentHandlers } from "../payments/payment-handlers.js";
import {
	createRequestQuota,
	type RequestQuota,
} from "../quota/request-quota.js";
import { createBot } from "./create-bot.js";
import { describeError } from "./describe-error.js";
import { registerMenu } from "./menu.js";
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
const REQUEST_QUOTA = Symbol("REQUEST_QUOTA");
const CLAUDE_REQUEST = { timeoutMs: 60_000, maxRetries: 2 };

const unlimitedOwners = (config: AppConfig): readonly number[] =>
	config.ownersUnlimited ? config.ownerTelegramIds : [];

class BotLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
	private readonly logger = new Logger(BotLifecycle.name);

	constructor(@Inject(BOT) private readonly bot: Bot) {}

	async onApplicationBootstrap(): Promise<void> {
		await registerMenu({ api: this.bot.api, logger: this.logger });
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
					models: {
						paid: { model: config.paidModel, rates: config.paidRates },
						free: { model: config.freeModel, rates: config.freeRates },
					},
					ownerIds: unlimitedOwners(config),
					maxOutputTokens: config.maxOutputTokens,
				}),
		},
		{
			provide: REQUEST_QUOTA,
			inject: [APP_CONFIG, DATA_SOURCE],
			useFactory: (config: AppConfig, dataSource: DataSource): RequestQuota =>
				createRequestQuota({
					database: dataSource,
					weeklyLimit: config.freeWeeklyRequests,
				}),
		},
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
		{
			provide: HISTORY_STORE,
			inject: [DATA_SOURCE],
			useFactory: (dataSource: DataSource): HistoryStore =>
				createPostgresHistory({ database: dataSource }),
		},
		{
			provide: CLAUDE_CLIENT,
			inject: [APP_CONFIG],
			useFactory: (config: AppConfig): ClaudeClient =>
				createClaudeClient({
					messages: createMessages({
						auth: config.claudeAuth,
						...CLAUDE_REQUEST,
					}),
					models: { paid: config.paidModel, free: config.freeModel },
					maxOutputTokens: config.maxOutputTokens,
				}),
		},
		{
			provide: CHAT_SERVICE,
			inject: [
				APP_CONFIG,
				CLAUDE_CLIENT,
				BILLING,
				HISTORY_STORE,
				REQUEST_QUOTA,
				CREDIT_LEDGER,
			],
			useFactory: (
				config: AppConfig,
				claude: ClaudeClient,
				billing: Billing,
				history: HistoryStore,
				quota: RequestQuota,
				ledger: CreditLedger,
			): ChatService =>
				createChatService({
					claude,
					billing,
					history,
					quota,
					balances: ledger,
					logger: new Logger("Chat"),
					ownerIds: unlimitedOwners(config),
					clock: () => new Date(),
					systemPrompt: config.systemPrompt,
					maxInputChars: config.maxInputChars,
					historyMaxMessages: config.historyMaxMessages,
					freeHistoryMaxMessages: config.freeHistoryMaxMessages,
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
			inject: [APP_CONFIG, RATE_LIMITER, CHAT_SERVICE, PAYMENT_HANDLERS],
			useFactory: (
				config: AppConfig,
				rateLimiter: RateLimiter,
				chat: ChatService,
				payments: ReturnType<typeof createPaymentHandlers>,
			): Bot =>
				createBot({
					token: config.telegramBotToken,
					environment: config.telegramEnvironment,
					rateLimiter,
					logger: new Logger("Bot"),
					payments,
					handlers: [
						createChatHandlers({
							chat,
							topUp: payments.sendTopUpMenu,
							clock: () => new Date(),
							paidModel: config.paidModel,
							freeModel: config.freeModel,
						}),
					],
				}),
		},
		BotLifecycle,
	],
})
export class BotModule {}
