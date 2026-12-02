import { Bot, type Context } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import type { BotInfo } from "../../src/bot/create-bot.js";
import {
	createChatHandlers,
	ERROR_MESSAGE,
	LOADING_MESSAGE,
	tooLongMessage,
	topUpNeededMessage,
	UNLIMITED_MESSAGE,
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
	topUpError,
	usageResult = {
		kind: "quota",
		used: 1,
		limit: 50,
		resetsAt: new Date("2026-12-07T00:00:00Z"),
		balance: 1_000_000n,
	},
}: {
	readonly usageResult?: UsageResult;
	readonly result?: ReplyResult;
	readonly failing?: Failing;
	readonly replyError?: Error;
	readonly topUpError?: Error;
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
	const topUp = vi.fn(async (_ctx: Context) => {
		if (topUpError) throw topUpError;
	});
	bot.use(
		createChatHandlers({
			chat,
			topUp,
			clock: () => new Date("2026-12-02T10:00:00Z"),
			paidModel: "claude-sonnet-5-5",
			freeModel: "claude-haiku-5-5",
		}),
	);
	return { bot, chat, sent, topUp };
};

const methods = (sent: readonly { method: string }[]): string[] =>
	sent.map((call) => call.method);

describe("/account", () => {
	it("replies with the plan status as HTML", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("/account", 7));

		expect(chat.usage).toHaveBeenCalledExactlyOnceWith(7);
		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					chat_id: 7,
					parse_mode: "HTML",
					text: [
						"Plan: Pay as you go",
						"💰 Balance: 1,000,000 credits",
						"🤖 Model: Claude Sonnet 5.5",
						"",
						"Top up: /buy",
					].join("\n"),
				}),
			},
		]);
	});

	it("shows the Free plan to a user without credits", async () => {
		const { bot, sent } = setup({
			usageResult: {
				kind: "quota",
				used: 20,
				limit: 30,
				resetsAt: new Date("2026-12-04T13:00:00Z"),
				balance: 0n,
			},
		});

		await bot.handleUpdate(textUpdate("/account", 7));

		expect(sent[0]?.payload).toMatchObject({
			parse_mode: "HTML",
			text: [
				"Plan: Free",
				"📊 Free requests left this week: 10 of 30",
				"Resets in 2d 3h",
				"💰 Balance: 0 credits",
				"🤖 Model: Claude Haiku 5.5",
				"",
				"Want Claude Sonnet 5.5? Top up: /buy",
			].join("\n"),
		});
	});

	it("tells owners they are unlimited, as plain text", async () => {
		const { bot, sent } = setup({ usageResult: { kind: "unlimited" } });

		await bot.handleUpdate(textUpdate("/account", 7));

		expect(UNLIMITED_MESSAGE).toBe("You have unlimited requests.");
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ text: UNLIMITED_MESSAGE }),
			},
		]);
		expect(sent[0]?.payload).not.toHaveProperty("parse_mode");
	});

	it("answers the Account button like /account", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("👤 Account", 7));

		expect(chat.usage).toHaveBeenCalledExactlyOnceWith(7);
		expect(chat.reply).not.toHaveBeenCalled();
		expect(sent[0]?.payload).toMatchObject({
			parse_mode: "HTML",
			text: expect.stringMatching(/^Plan: Pay as you go\n/),
		});
	});

	it("treats text that only contains the Account button label as a normal question", async () => {
		const { bot, chat } = setup();

		await bot.handleUpdate(textUpdate("👤 Account please", 7));

		expect(chat.usage).not.toHaveBeenCalled();
		expect(chat.reply).toHaveBeenCalledOnce();
	});

	it("no longer answers the old /usage and /balance commands", async () => {
		const { bot, chat, sent } = setup();

		await bot.handleUpdate(textUpdate("/usage", 7));
		await bot.handleUpdate(textUpdate("/balance", 7));

		expect(chat.usage).not.toHaveBeenCalled();
		expect(sent).toEqual([]);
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

	it("asks the user to top up when the free requests and the balance are used up, and says when free requests renew", async () => {
		const resetsAt = new Date("2026-12-07T00:00:00Z");
		const { bot, sent, topUp } = setup({
			result: { kind: "top_up_needed", used: 50, limit: 50, resetsAt },
		});

		await bot.handleUpdate(textUpdate("x"));

		expect(sent[1]?.payload.text).toBe(
			"You have used all 50 free requests for this week and your balance is empty. Choose a top-up below to continue. Free requests renew on 2026-12-07 at 00:00 UTC.",
		);
		expect(topUp).toHaveBeenCalledOnce();
		expect(topUpNeededMessage({ limit: 50, resetsAt })).toBe(
			sent[1]?.payload.text,
		);
	});

	it("sends the invoices only after the top-up message", async () => {
		const resetsAt = new Date("2026-12-07T00:00:00Z");
		const { bot, sent, topUp } = setup({
			result: { kind: "top_up_needed", used: 50, limit: 50, resetsAt },
		});
		topUp.mockImplementation(async (ctx) => {
			await ctx.reply("INVOICES");
		});

		await bot.handleUpdate(textUpdate("x"));

		expect(sent.map((call) => call.payload.text)).toEqual([
			"Thinking…",
			expect.stringContaining("balance is empty"),
			"INVOICES",
		]);
	});

	it.each([
		["a reply", { kind: "reply", text: "hello", usage } as ReplyResult],
		["a declined request", { kind: "declined" } as ReplyResult],
		["an over-long message", { kind: "too_long", maxChars: 5 } as ReplyResult],
	])("does not send invoices for %s", async (_name, result) => {
		const { bot, topUp } = setup({ result });

		await bot.handleUpdate(textUpdate("x"));

		expect(topUp).not.toHaveBeenCalled();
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
