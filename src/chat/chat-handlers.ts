import { Composer, type Context } from "grammy";
import type { ChatService, ReplyResult } from "./chat-service.js";
import { splitMessage } from "./split-message.js";

export const CLEARED_MESSAGE = "Conversation cleared.";
export const DECLINED_MESSAGE = "I can't help with that request.";
export const LOADING_MESSAGE = "Thinking…";
export const ERROR_MESSAGE = "Something went wrong. Please try again.";
export const tooLongMessage = (maxChars: number): string =>
	`Your message is too long. The limit is ${maxChars} characters.`;

const textOf = (result: ReplyResult): string => {
	if (result.kind === "too_long") return tooLongMessage(result.maxChars);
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
