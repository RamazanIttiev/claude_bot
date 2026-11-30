import {
	Inject,
	Logger,
	Module,
	type OnApplicationBootstrap,
	type OnApplicationShutdown,
} from "@nestjs/common";
import type { Bot } from "grammy";
import { APP_CONFIG } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { BALANCE_CHECK, type BalanceCheck, noBalances } from "./access.js";
import { createBot } from "./create-bot.js";
import { describeError } from "./describe-error.js";
import { createInMemoryRateLimiter, type RateLimiter } from "./rate-limit.js";

export const BOT = Symbol("BOT");
export const RATE_LIMITER = Symbol("RATE_LIMITER");

const RATE_LIMIT = { limit: 10, windowMs: 60_000 };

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
		{
			provide: BOT,
			inject: [APP_CONFIG, BALANCE_CHECK, RATE_LIMITER],
			useFactory: (
				config: AppConfig,
				balances: BalanceCheck,
				rateLimiter: RateLimiter,
			): Bot =>
				createBot({
					token: config.telegramBotToken,
					ownerIds: config.ownerTelegramIds,
					balances,
					rateLimiter,
					logger: new Logger("Bot"),
				}),
		},
		BotLifecycle,
	],
})
export class BotModule {}
