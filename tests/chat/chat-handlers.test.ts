import { Bot, type Context } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import type { BotInfo } from "../../src/bot/create-bot.js";
import {
	createChatHandlers,
	ERROR_MESSAGE,
	LOADING_MESSAGE,
	limitReachedMessage,
	tooLongMessage,
	UNLIMITED_MESSAGE,
	usageMessage,
} from "../../src/chat/chat-handlers.js";
import type {
	ChatService,
	ReplyResult,
	UsageResult,
} from "../../src/chat/chat-service.js";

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

const LOADING_ID = 500;

type Failing = ReadonlySet<string>;

const setup = ({
	result = { kind: "reply", text: "hello", usage },
	failing = new Set<string>(),
	replyError,
	usageResult = {
		kind: "quota",
		plan: "free",
		used: 1,
		limit: 50,
		resetsAt: new Date("2026-12-07T00:00:00Z"),
	},
}: {
	readonly usageResult?: UsageResult;
	readonly result?: ReplyResult;
	readonly failing?: Failing;
	readonly replyError?: Error;
} = {}) => {
	const chat: ChatService = {
		reply: vi.fn(async () => {
			if (replyError) throw replyError;
			return result;
		}),
		clear: vi.fn(async () => {}),
		usage: vi.fn(async () => usageResult),
	};
	const sent: { method: string; payload: Record<string, unknown> }[] = [];
	const bot = new Bot<Context>("123:abc", { botInfo });
	bot.api.config.use(async (_prev, method, payload) => {
		sent.push({ method, payload: { ...payload } });
		if (failing.has(method))
			return {
				ok: false as const,
				error_code: 400,
				description: "Bad Request: message to edit not found",
			};
		const sends = sent.filter((call) => call.method === "sendMessage").length;
		return {
			ok: true as const,
			result: (method === "sendMessage"
				? { message_id: LOADING_ID + sends - 1 }
				: true) as never,
		};
	});
	bot.use(createChatHandlers({ chat }));
	return { bot, chat, sent };
};

const methods = (sent: readonly { method: string }[]): string[] =>
	sent.map((call) => call.method);

describe("/usage", () => {
	it("replies with the weekly counter and the reset date", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("/usage", 7));

		expect(chat.usage).toHaveBeenCalledExactlyOnceWith(7);
		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					chat_id: 7,
					text: "Weekly Requests: 1/50\nResets on 2026-12-07 at 00:00 UTC.",
				}),
			},
		]);
	});

	it("tells owners they are unlimited", async () => {
		const { bot, sent } = setup({ usageResult: { kind: "unlimited" } });

		await bot.handleUpdate(textUpdate("/usage", 7));

		expect(UNLIMITED_MESSAGE).toBe("You have unlimited requests.");
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ text: UNLIMITED_MESSAGE }),
			},
		]);
	});

	it("formats the counter with the reset date", () => {
		expect(
			usageMessage({
				plan: "free",
				used: 50,
				limit: 50,
				resetsAt: new Date("2026-12-14T00:00:00Z"),
			}),
		).toBe("Weekly Requests: 50/50\nResets on 2026-12-14 at 00:00 UTC.");
	});
});

describe("premium messages", () => {
	const resetsAt = new Date("2026-12-03T00:00:00Z");

	it("formats the premium counter as daily requests", () => {
		expect(
			usageMessage({ plan: "premium", used: 3, limit: 50, resetsAt }),
		).toBe("Daily Requests: 3/50\nResets on 2026-12-03 at 00:00 UTC.");
	});

	it("tells a premium user when the daily limit resets, without offering /buy", () => {
		expect(limitReachedMessage({ plan: "premium", limit: 50, resetsAt })).toBe(
			"You have used all 50 requests for today. The limit resets on 2026-12-03 at 00:00 UTC.",
		);
	});

	it("answers /usage for a premium user with the daily counter", async () => {
		const { bot, sent } = setup({
			usageResult: {
				kind: "quota",
				plan: "premium",
				used: 3,
				limit: 50,
				resetsAt,
			},
		});

		await bot.handleUpdate(textUpdate("/usage", 7));

		expect(sent[0]?.payload.text).toBe(
			"Daily Requests: 3/50\nResets on 2026-12-03 at 00:00 UTC.",
		);
	});
});

describe("chat handlers", () => {
	it("has user-facing texts for loading and failure", () => {
		expect(LOADING_MESSAGE).toBe("Thinking…");
		expect(ERROR_MESSAGE).toBe("Something went wrong. Please try again.");
	});

	it("shows a loading message, then replaces it with Claude's reply", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("hi there", 7));

		expect(chat.reply).toHaveBeenCalledWith({ userId: 7, text: "hi there" });
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					chat_id: 7,
					text: LOADING_MESSAGE,
				}),
			},
			{
				method: "editMessageText",
				payload: expect.objectContaining({
					chat_id: 7,
					message_id: LOADING_ID,
					text: "hello",
				}),
			},
		]);
	});

	it("splits a long reply: first piece replaces the loading message, the rest follow in order", async () => {
		const text = `${"a".repeat(4000)}\n\n${"b".repeat(4000)}\n\n${"c".repeat(100)}`;
		const { bot, sent } = setup({ result: { kind: "reply", text, usage } });

		await bot.handleUpdate(textUpdate("go"));

		expect(methods(sent)).toEqual([
			"sendMessage",
			"editMessageText",
			"sendMessage",
			"sendMessage",
		]);
		expect(sent.slice(1).map((call) => call.payload.text)).toEqual([
			"a".repeat(4000),
			"b".repeat(4000),
			"c".repeat(100),
		]);
	});

	it("tells the user when the message is too long, in place of the loading message", async () => {
		const { bot, sent } = setup({ result: { kind: "too_long", maxChars: 50 } });

		await bot.handleUpdate(textUpdate("x"));

		expect(methods(sent)).toEqual(["sendMessage", "editMessageText"]);
		expect(sent[1]?.payload).toEqual(
			expect.objectContaining({
				message_id: LOADING_ID,
				text: tooLongMessage(50),
			}),
		);
		expect(tooLongMessage(50)).toContain("50");
	});

	it("tells the user when the weekly limit is used up and when it resets", async () => {
		const resetsAt = new Date("2026-12-07T00:00:00Z");
		const { bot, sent } = setup({
			result: {
				kind: "limit_reached",
				plan: "free",
				used: 50,
				limit: 50,
				resetsAt,
			},
		});

		await bot.handleUpdate(textUpdate("x"));

		expect(sent[1]?.payload.text).toBe(
			"You have used all 50 requests for this week. The limit resets on 2026-12-07 at 00:00 UTC. Send /buy to get Premium, which has a daily limit instead.",
		);
		expect(limitReachedMessage({ plan: "free", limit: 50, resetsAt })).toBe(
			sent[1]?.payload.text,
		);
	});

	it("treats a whitespace-only reply as declined instead of sending an empty message", async () => {
		const { bot, sent } = setup({
			result: { kind: "reply", text: " \n ", usage },
		});

		await bot.handleUpdate(textUpdate("x"));

		expect(methods(sent)).toEqual(["sendMessage", "editMessageText"]);
		expect(sent[1]?.payload.text).toBe("I can't help with that request.");
	});

	it("tells the user when Claude declined, in place of the loading message", async () => {
		const { bot, sent } = setup({ result: { kind: "declined" } });

		await bot.handleUpdate(textUpdate("x"));

		expect(methods(sent)).toEqual(["sendMessage", "editMessageText"]);
		expect(sent[1]?.payload).toEqual(
			expect.objectContaining({
				message_id: LOADING_ID,
				text: "I can't help with that request.",
			}),
		);
	});

	it("resolves the loading message with an error text when Claude fails, and still reports the error", async () => {
		const failure = new Error("claude down");
		const { bot, sent } = setup({ replyError: failure });

		await expect(bot.handleUpdate(textUpdate("x"))).rejects.toMatchObject({
			error: failure,
		});

		expect(methods(sent)).toEqual(["sendMessage", "editMessageText"]);
		expect(sent[1]?.payload).toEqual(
			expect.objectContaining({
				message_id: LOADING_ID,
				text: ERROR_MESSAGE,
			}),
		);
	});

	it("still reports the original Claude error when the error text cannot be shown", async () => {
		const failure = new Error("claude down");
		const { bot } = setup({
			replyError: failure,
			failing: new Set(["editMessageText"]),
		});

		await expect(bot.handleUpdate(textUpdate("x"))).rejects.toMatchObject({
			error: failure,
		});
	});

	it("deletes the loading message and sends the reply fresh when it cannot be edited", async () => {
		const { bot, sent } = setup({ failing: new Set(["editMessageText"]) });

		await bot.handleUpdate(textUpdate("x"));

		expect(methods(sent)).toEqual([
			"sendMessage",
			"editMessageText",
			"deleteMessage",
			"sendMessage",
		]);
		expect(sent[2]?.payload).toEqual(
			expect.objectContaining({ chat_id: 7, message_id: LOADING_ID }),
		);
		expect(sent[3]?.payload.text).toBe("hello");
	});

	it("still sends the reply when the loading message cannot be deleted either", async () => {
		const { bot, sent } = setup({
			failing: new Set(["editMessageText", "deleteMessage"]),
		});

		await bot.handleUpdate(textUpdate("x"));

		expect(sent.at(-1)).toEqual({
			method: "sendMessage",
			payload: expect.objectContaining({ text: "hello" }),
		});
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
