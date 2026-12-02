import { Composer, type Context, type Filter } from "grammy";
import { messages } from "../messages/catalog.js";
import type { ChatService, ReplyResult } from "./chat-service.js";
import { createDraftStream } from "./draft-stream.js";
import { splitMessage } from "./split-message.js";
import { statusMessage } from "./status-message.js";

export const CLEARED_MESSAGE = "Conversation cleared.";
export const DECLINED_MESSAGE = "I can't help with that request.";
export const DRAFT_PLACEHOLDER = "...";
export const DRAFT_INTERVAL_MS = 1000;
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

export const UNLIMITED_MESSAGE = messages.status.unlimited;

const textOf = (result: ReplyResult): string => {
	if (result.kind === "too_long") return tooLongMessage(result.maxChars);
	if (result.kind === "top_up_needed") return topUpNeededMessage(result);
	if (result.kind === "declined") return DECLINED_MESSAGE;
	return result.text;
};

export const createChatHandlers = ({
	chat,
	topUp,
	clock,
	paidModel,
	freeModel,
}: {
	readonly chat: ChatService;
	readonly topUp: (ctx: Context) => Promise<void>;
	readonly clock: () => Date;
	readonly paidModel: string;
	readonly freeModel: string;
}): Composer<Context> => {
	const composer = new Composer<Context>();

	const texts = composer.on("message:text");

	texts.command("clear", async (ctx) => {
		await chat.clear(ctx.from.id);
		await ctx.reply(CLEARED_MESSAGE);
	});

	const showAccount = async (ctx: Filter<Context, "message:text">) => {
		const usage = await chat.usage(ctx.from.id);
		if (usage.kind === "unlimited") {
			await ctx.reply(UNLIMITED_MESSAGE);
			return;
		}
		await ctx.reply(
			statusMessage({ usage, now: clock(), paidModel, freeModel }),
			{ parse_mode: "HTML" },
		);
	};

	texts.command("account", showAccount);
	texts.hears(messages.buttons.account, showAccount);

	texts.use(async (ctx) => {
		if (ctx.message.text.startsWith("/")) return;
		const sendDraft = (text: string) =>
			ctx.api.sendMessageDraft(ctx.chat.id, ctx.message.message_id, text);
		const typing = ctx.api
			.sendChatAction(ctx.chat.id, "typing")
			.catch(() => undefined);
		const placeholder = sendDraft(DRAFT_PLACEHOLDER).catch(() => undefined);
		const draft = createDraftStream({
			send: (text) => placeholder.then(() => sendDraft(text)),
			now: () => clock().getTime(),
			intervalMs: DRAFT_INTERVAL_MS,
		});
		const finishDrafts = () =>
			Promise.all([draft.settle(), placeholder, typing]);
		const result = await chat
			.reply({
				userId: ctx.from.id,
				text: ctx.message.text,
				onText: draft.push,
			})
			.catch(async (error: unknown) => {
				await finishDrafts();
				await ctx.reply(ERROR_MESSAGE).catch(() => undefined);
				throw error;
			});
		await finishDrafts();
		const [first = DECLINED_MESSAGE, ...rest] = splitMessage({
			text: textOf(result),
		});
		await ctx.reply(first);
		for (const piece of rest) await ctx.reply(piece);
		if (result.kind === "top_up_needed") await topUp(ctx);
	});

	return composer;
};
