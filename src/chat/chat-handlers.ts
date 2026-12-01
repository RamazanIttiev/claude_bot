import { Composer, type Context } from "grammy";
import { formatStars } from "../credits/stars.js";
import type { ChatService, ReplyResult } from "./chat-service.js";
import { splitMessage } from "./split-message.js";

export const CLEARED_MESSAGE = "Conversation cleared.";
export const DECLINED_MESSAGE = "I can't help with that request.";
export const LOADING_MESSAGE = "Thinking…";
export const ERROR_MESSAGE = "Something went wrong. Please try again.";
export const tooLongMessage = (maxChars: number): string =>
	`Your message is too long. The limit is ${maxChars} characters.`;

export const topUpNeededMessage = ({
	limit,
	resetsAt,
}: {
	readonly limit: number;
	readonly resetsAt: Date;
}): string =>
	`You have used all ${limit} free requests for this week and your balance is empty. Choose a top-up below to continue. Free requests renew on ${resetsAt.toISOString().slice(0, 10)} at 00:00 UTC.`;

export const UNLIMITED_MESSAGE = "You have unlimited requests.";

export const usageMessage = ({
	used,
	limit,
	resetsAt,
	balance,
	creditsPerStar,
}: {
	readonly used: number;
	readonly limit: number;
	readonly resetsAt: Date;
	readonly balance: bigint;
	readonly creditsPerStar: number;
}): string =>
	`Free requests: ${used}/${limit} this week (resets on ${resetsAt.toISOString().slice(0, 10)} at 00:00 UTC)\nBalance: ${formatStars({ credits: balance, creditsPerStar })} Stars`;

export const balanceMessage = ({
	balance,
	creditsPerStar,
}: {
	readonly balance: bigint;
	readonly creditsPerStar: number;
}): string =>
	`Balance: ${formatStars({ credits: balance, creditsPerStar })} Stars${balance === 0n ? "\nSend /buy to top up." : ""}`;

const textOf = (result: ReplyResult): string => {
	if (result.kind === "too_long") return tooLongMessage(result.maxChars);
	if (result.kind === "top_up_needed") return topUpNeededMessage(result);
	if (result.kind === "declined") return DECLINED_MESSAGE;
	return result.text;
};

export const createChatHandlers = ({
	chat,
	topUp,
	creditsPerStar,
}: {
	readonly chat: ChatService;
	readonly topUp: (ctx: Context) => Promise<void>;
	readonly creditsPerStar: number;
}): Composer<Context> => {
	const composer = new Composer<Context>();

	const texts = composer.on("message:text");

	texts.command("clear", async (ctx) => {
		await chat.clear(ctx.from.id);
		await ctx.reply(CLEARED_MESSAGE);
	});

	texts.command("usage", async (ctx) => {
		const result = await chat.usage(ctx.from.id);
		await ctx.reply(
			result.kind === "unlimited"
				? UNLIMITED_MESSAGE
				: usageMessage({ ...result, creditsPerStar }),
		);
	});

	texts.command("balance", async (ctx) => {
		const result = await chat.usage(ctx.from.id);
		await ctx.reply(
			result.kind === "unlimited"
				? UNLIMITED_MESSAGE
				: balanceMessage({ ...result, creditsPerStar }),
		);
	});

	texts.use(async (ctx) => {
		if (ctx.message.text.startsWith("/")) return;
		const chatId = ctx.chat.id;
		const loading = await ctx.reply(LOADING_MESSAGE);
		const edit = (text: string) =>
			ctx.api.editMessageText(chatId, loading.message_id, text);
		const result = await chat
			.reply({ userId: ctx.from.id, text: ctx.message.text })
			.catch(async (error: unknown) => {
				await edit(ERROR_MESSAGE).catch(() => undefined);
				throw error;
			});
		const [first = DECLINED_MESSAGE, ...rest] = splitMessage({
			text: textOf(result),
		});
		await edit(first).catch(async () => {
			await ctx.api
				.deleteMessage(chatId, loading.message_id)
				.catch(() => undefined);
			await ctx.reply(first);
		});
		for (const piece of rest) await ctx.reply(piece);
		if (result.kind === "top_up_needed") await topUp(ctx);
	});

	return composer;
};
