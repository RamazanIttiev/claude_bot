import { Composer, type Context } from "grammy";
import type { ChatService } from "./chat-service.js";

export const CLEARED_MESSAGE = "Conversation cleared.";
export const DECLINED_MESSAGE = "I can't help with that request.";
export const tooLongMessage = (maxChars: number): string =>
	`Your message is too long. The limit is ${maxChars} characters.`;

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
		const result = await chat.reply({
			userId: ctx.from.id,
			text: ctx.message.text,
		});
		if (result.kind === "too_long")
			return void (await ctx.reply(tooLongMessage(result.maxChars)));
		if (result.kind === "declined")
			return void (await ctx.reply(DECLINED_MESSAGE));
		await ctx.reply(result.text);
	});

	return composer;
};
