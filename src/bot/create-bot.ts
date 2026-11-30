import {
	Bot,
	type BotConfig,
	type BotError,
	type Context,
	type Middleware,
} from "grammy";
import { type BalanceCheck, isOwner } from "./access.js";
import { describeError } from "./describe-error.js";
import type { RateLimiter } from "./rate-limit.js";

export type BotInfo = NonNullable<BotConfig<Context>["botInfo"]>;

export type BotLogger = {
	error(message: string, context: Record<string, unknown>): void;
};

export type CreateBotOptions = {
	readonly token: string;
	readonly botInfo?: BotInfo;
	readonly ownerIds: readonly number[];
	readonly balances: BalanceCheck;
	readonly rateLimiter: RateLimiter;
	readonly logger: BotLogger;
	readonly apiRoot?: string;
	readonly handlers?: readonly Middleware<Context>[];
};

export const NO_CREDITS_MESSAGE =
	"You need credits to use this bot. Credits are not available yet.";
export const GREETING = "Hello! Send me a message.";

export const createBot = ({
	token,
	botInfo,
	ownerIds,
	balances,
	rateLimiter,
	logger,
	handlers = [],
	apiRoot,
}: CreateBotOptions): Bot => {
	const bot = new Bot(token, {
		...(botInfo && { botInfo }),
		...(apiRoot && { client: { apiRoot } }),
	});

	const guarded = bot.errorBoundary((error: BotError) => {
		logger.error("Update handling failed", {
			updateId: error.ctx.update.update_id,
			error: describeError(error.error),
		});
	});

	guarded.use(async (ctx, next) => {
		const userId = ctx.from?.id;
		if (userId === undefined) return;
		if (!(await rateLimiter.tryConsume(String(userId)))) return;
		if (
			isOwner({ ownerIds, userId }) ||
			(await balances.hasPositiveBalance(userId))
		)
			return next();
		await ctx.reply(NO_CREDITS_MESSAGE);
	});

	guarded.command("start", (ctx) => ctx.reply(GREETING));
	guarded.use(...handlers);

	return bot;
};
