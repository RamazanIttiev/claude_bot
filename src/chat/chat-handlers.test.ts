import { Bot, type Context } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import type { BotInfo } from "../bot/create-bot.js";
import { createChatHandlers, tooLongMessage } from "./chat-handlers.js";
import type { ChatService, ReplyResult } from "./chat-service.js";

const botInfo: BotInfo = {
	id: 99,
	is_bot: true as const,
	first_name: "Test",
	username: "test_bot",
	can_join_groups: true,
	can_read_all_group_messages: false,
	supports_inline_queries: false,
	can_connect_to_business: false,
	has_main_web_app: false,
	supports_guest_queries: false,
	needs_inline_query_location: false,
	has_topic_sidebar: false,
	can_manage_bots: false,
	supports_join_request_queries: false,
	has_topics_enabled: false,
	allows_users_to_create_topics: false,
};

const textUpdate = (text: string, userId = 7): Update => ({
	update_id: 1,
	message: {
		message_id: 10,
		date: 0,
		chat: { id: userId, type: "private", first_name: "U" },
		from: { id: userId, is_bot: false, first_name: "U" },
		text,
		...(text.startsWith("/") && {
			entities: [
				{
					type: "bot_command" as const,
					offset: 0,
					length: text.split(" ")[0]?.length ?? 0,
				},
			],
		}),
	},
});

const usage = {
	inputTokens: 1,
	outputTokens: 1,
	cacheCreationInputTokens: 0,
	cacheReadInputTokens: 0,
};

const setup = (
	result: ReplyResult = { kind: "reply", text: "hello", usage },
) => {
	const chat: ChatService = {
		reply: vi.fn(async () => result),
		clear: vi.fn(async () => {}),
	};
	const sent: { method: string; payload: Record<string, unknown> }[] = [];
	const bot = new Bot<Context>("123:abc", { botInfo });
	bot.api.config.use(async (_prev, method, payload) => {
		sent.push({ method, payload: { ...payload } });
		return {
			ok: true as const,
			result: true as never,
		};
	});
	bot.use(createChatHandlers({ chat }));
	return { bot, chat, sent };
};

describe("chat handlers", () => {
	it("answers a text message with Claude's reply", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("hi there", 7));

		expect(chat.reply).toHaveBeenCalledWith({ userId: 7, text: "hi there" });
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ chat_id: 7, text: "hello" }),
			},
		]);
	});

	it("tells the user when the message is too long", async () => {
		const { bot, sent } = setup({ kind: "too_long", maxChars: 50 });

		await bot.handleUpdate(textUpdate("x"));

		expect(sent[0]?.payload.text).toBe(tooLongMessage(50));
		expect(tooLongMessage(50)).toContain("50");
	});

	it("tells the user when Claude declined", async () => {
		const { bot, sent } = setup({ kind: "declined" });

		await bot.handleUpdate(textUpdate("x"));

		expect(sent[0]?.payload.text).toBe("I can't help with that request.");
	});

	it("clears the conversation on /clear and confirms", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("/clear", 7));

		expect(chat.clear).toHaveBeenCalledWith(7);
		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent[0]?.payload.text).toBe("Conversation cleared.");
	});

	it("does not send other commands to Claude", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("/unknown"));

		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent).toEqual([]);
	});

	it("ignores updates that are not text messages", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate({
			update_id: 2,
			message: {
				message_id: 11,
				date: 0,
				chat: { id: 7, type: "private", first_name: "U" },
				from: { id: 7, is_bot: false, first_name: "U" },
				photo: [{ file_id: "a", file_unique_id: "b", width: 1, height: 1 }],
			},
		});

		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent).toEqual([]);
	});
});
