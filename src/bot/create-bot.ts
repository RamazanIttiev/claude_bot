import {
	Bot,
	type BotConfig,
	type BotError,
	type Composer,
	type Context,
	type Middleware,
} from "grammy";
import { describeError } from "./describe-error.js";
import type { RateLimiter } from "./rate-limit.js";

export type BotInfo = NonNullable<BotConfig<Context>["botInfo"]>;

export type BotLogger = {
	error(message: string, context: Record<string, unknown>): void;
};

export type CreateBotOptions = {
	readonly token: string;
	readonly botInfo?: BotInfo;
	readonly rateLimiter: RateLimiter;
	readonly logger: BotLogger;
	readonly apiRoot?: string;
	readonly environment?: "prod" | "test";
	readonly payments?: {
		readonly updates: Composer<Context>;
		readonly commands: Composer<Context>;
	};
	readonly handlers?: readonly Middleware<Context>[];
};

export const GREETING = [
	"Hello! Send me a message and I will reply.",
	"",
	"Commands:",
	"/start - show this message",
	"/buy - top up with Telegram Stars",
	"/balance - show your balance in Stars",
	"/clear - forget the conversation so far",
	"/usage - show your free requests and balance",
	"/terms - how it works",
	"/paysupport - help with a payment",
].join("\n");

export const createBot = ({
	token,
	botInfo,
	rateLimiter,
	logger,
	handlers = [],
	payments,
	apiRoot,
	environment,
}: CreateBotOptions): Bot => {
	const bot = new Bot(token, {
		...(botInfo && { botInfo }),
		client: {
			...(apiRoot && { apiRoot }),
			...(environment && { environment }),
		},
	});

	const guarded = bot.errorBoundary((error: BotError) => {
		logger.error("Update handling failed", {
			updateId: error.ctx.update.update_id,
			error: describeError(error.error),
		});
	});

	if (payments) guarded.use(payments.updates);

	guarded.use(async (ctx, next) => {
		const userId = ctx.from?.id;
		if (userId === undefined) return;
		if (!(await rateLimiter.tryConsume(String(userId)))) return;
		if (!payments) return next();
		return payments.commands.middleware()(ctx, next);
	});

	guarded.command("start", (ctx) => ctx.reply(GREETING));
	guarded.use(...handlers);

	return bot;
};
