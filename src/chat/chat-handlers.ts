import { Composer, type Context } from "grammy";
import type { ChatService, Plan, ReplyResult } from "./chat-service.js";
import { splitMessage } from "./split-message.js";

export const CLEARED_MESSAGE = "Conversation cleared.";
export const DECLINED_MESSAGE = "I can't help with that request.";
export const LOADING_MESSAGE = "Thinking…";
export const ERROR_MESSAGE = "Something went wrong. Please try again.";
export const tooLongMessage = (maxChars: number): string =>
	`Your message is too long. The limit is ${maxChars} characters.`;

const resetDate = (resetsAt: Date): string =>
	resetsAt.toISOString().slice(0, 10);

export const limitReachedMessage = ({
	plan,
	limit,
	resetsAt,
}: {
	readonly plan: Plan;
	readonly limit: number;
	readonly resetsAt: Date;
}): string =>
	plan === "premium"
		? `You have used all ${limit} requests for today. The limit resets on ${resetDate(resetsAt)} at 00:00 UTC.`
		: `You have used all ${limit} requests for this week. The limit resets on ${resetDate(resetsAt)} at 00:00 UTC. Send /buy to get Premium, which has a daily limit instead.`;

export const UNLIMITED_MESSAGE = "You have unlimited requests.";

export const usageMessage = ({
	plan,
	used,
	limit,
	resetsAt,
}: {
	readonly plan: Plan;
	readonly used: number;
	readonly limit: number;
	readonly resetsAt: Date;
}): string =>
	`${plan === "premium" ? "Daily" : "Weekly"} Requests: ${used}/${limit}\nResets on ${resetDate(resetsAt)} at 00:00 UTC.`;

const textOf = (result: ReplyResult): string => {
	if (result.kind === "too_long") return tooLongMessage(result.maxChars);
	if (result.kind === "limit_reached") return limitReachedMessage(result);
	if (result.kind === "declined") return DECLINED_MESSAGE;
	return result.text;
};

export const createChatHandlers = ({
	chat,
}: {
	readonly chat: ChatService;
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
			result.kind === "unlimited" ? UNLIMITED_MESSAGE : usageMessage(result),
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
	});

	return composer;
};
