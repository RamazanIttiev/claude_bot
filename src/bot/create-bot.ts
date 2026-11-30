import {
	Bot,
	type BotConfig,
	type BotError,
	type Composer,
	type Context,
	type Middleware,
	type NextFunction,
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
	readonly environment?: "prod" | "test";
	readonly payments?: {
		readonly updates: Composer<Context>;
		readonly commands: Composer<Context>;
	};
	readonly handlers?: readonly Middleware<Context>[];
};

export const NO_CREDITS_MESSAGE =
	"You need credits to use this bot. Send /buy to get some.";
export const GREETING = [
	"Hello! Send me a message and I will reply.",
	"",
	"Commands:",
	"/start - show this message",
	"/buy - buy credits with Telegram Stars",
	"/clear - forget the conversation so far",
	"/terms - how credits work",
	"/paysupport - help with a payment",
].join("\n");

export const createBot = ({
	token,
	botInfo,
	ownerIds,
	balances,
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

	const requireCredits =
		(userId: number) =>
		async (ctx: Context, next: NextFunction): Promise<void> => {
			if (
				isOwner({ ownerIds, userId }) ||
				(await balances.hasPositiveBalance(userId))
			)
				return next();
			await ctx.reply(NO_CREDITS_MESSAGE);
		};

	guarded.use(async (ctx, next) => {
		const userId = ctx.from?.id;
		if (userId === undefined) return;
		if (!(await rateLimiter.tryConsume(String(userId)))) return;
		const gate = requireCredits(userId);
		if (!payments) return gate(ctx, next);
		return payments.commands.middleware()(ctx, () => gate(ctx, next));
	});

	guarded.command("start", (ctx) => ctx.reply(GREETING));
	guarded.use(...handlers);

	return bot;
};
