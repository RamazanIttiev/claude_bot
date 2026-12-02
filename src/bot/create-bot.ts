import {
	Bot,
	type BotConfig,
	type BotError,
	type Composer,
	type Context,
	Keyboard,
	type Middleware,
} from "grammy";
import { messages } from "../messages/catalog.js";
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

export const GREETING = messages.greeting;

const chatKeyboard = (): Keyboard =>
	new Keyboard()
		.text(messages.buttons.account)
		.text(messages.buttons.topUp)
		.persistent()
		.resized();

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

	guarded.command("start", (ctx) =>
		ctx.reply(GREETING, { reply_markup: chatKeyboard() }),
	);
	guarded.use(...handlers);

	return bot;
};
