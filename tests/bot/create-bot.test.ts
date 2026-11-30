import { createServer, type Server } from "node:http";
import { Composer, type Context } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BalanceCheck } from "../../src/bot/access.js";
import {
	type BotInfo,
	createBot,
	NO_CREDITS_MESSAGE,
} from "../../src/bot/create-bot.js";
import type { RateLimiter } from "../../src/bot/rate-limit.js";

const OWNER = 1;
const PAYING = 2;
const BROKE = 3;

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

const commandUpdate = ({
	userId,
	updateId,
	command,
}: {
	userId: number;
	updateId: number;
	command: string;
}): Update => ({
	update_id: updateId,
	message: {
		message_id: 10,
		date: 0,
		chat: { id: userId, type: "private", first_name: "U" },
		from: { id: userId, is_bot: false, first_name: "U" },
		text: `/${command}`,
		entities: [{ type: "bot_command", offset: 0, length: command.length + 1 }],
	},
});

const startUpdate = (userId: number, updateId = 1) =>
	commandUpdate({ userId, updateId, command: "start" });

const boomUpdate = (updateId: number) =>
	commandUpdate({ userId: OWNER, updateId, command: "boom" });

const boomWith = (fail: () => unknown) => {
	const composer = new Composer<Context>();
	composer.command("boom", async () => {
		await fail();
	});
	return composer;
};

type Sent = { method: string; payload: Record<string, unknown> };

const fakeTelegram = async () => {
	const sent: Sent[] = [];
	const urls: string[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			urls.push(String(req.url));
			sent.push({
				method: String(req.url).split("/").pop() ?? "",
				payload: JSON.parse(Buffer.concat(chunks).toString()),
			});
			res.setHeader("content-type", "application/json");
			res.end(
				JSON.stringify({
					ok: true,
					result: { message_id: 1, date: 0, chat: { id: 1, type: "private" } },
				}),
			);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (address === null || typeof address === "string")
		throw new Error("fake Telegram server has no port");
	const { port } = address;
	return { sent, urls, apiRoot: `http://127.0.0.1:${port}`, server };
};

const servers: Server[] = [];

const setup = async ({
	allowRate = true,
	paying = [PAYING],
	handlers = [],
	payments,
	environment,
}: {
	allowRate?: boolean;
	paying?: readonly number[];
	handlers?: readonly Composer<Context>[];
	payments?: { updates: Composer<Context>; commands: Composer<Context> };
	environment?: "prod" | "test";
} = {}) => {
	const telegram = await fakeTelegram();
	servers.push(telegram.server);
	const { sent } = telegram;
	const rateKeys: string[] = [];
	const rateLimiter: RateLimiter = {
		tryConsume: async (key) => {
			rateKeys.push(key);
			return allowRate;
		},
	};
	const balances: BalanceCheck = {
		hasPositiveBalance: async (userId) => paying.includes(userId),
	};
	const logger = { error: vi.fn() };
	const bot = createBot({
		token: "123:abc",
		botInfo,
		ownerIds: [OWNER],
		balances,
		rateLimiter,
		logger,
		handlers,
		...(payments && { payments }),
		...(environment && { environment }),
		apiRoot: telegram.apiRoot,
	});
	return { bot, sent, urls: telegram.urls, rateKeys, logger };
};

afterEach(async () => {
	await Promise.all(
		servers
			.splice(0)
			.map((server) => new Promise((resolve) => server.close(resolve))),
	);
});

describe("bot access control", () => {
	it("greets an owner without checking the balance", async () => {
		const { bot, sent } = await setup({ paying: [] });

		await bot.handleUpdate(startUpdate(OWNER));

		expect(sent).toHaveLength(1);
		expect(sent[0]?.method).toBe("sendMessage");
		expect(sent[0]?.payload.chat_id).toBe(OWNER);
	});

	it("greets a user with a positive balance", async () => {
		const { bot, sent } = await setup();

		await bot.handleUpdate(startUpdate(PAYING));

		expect(sent).toHaveLength(1);
		expect(sent[0]?.payload.text).toBe(
			[
				"Hello! Send me a message and I will reply.",
				"",
				"Commands:",
				"/start - show this message",
				"/buy - buy credits with Telegram Stars",
				"/clear - forget the conversation so far",
				"/terms - how credits work",
				"/paysupport - help with a payment",
			].join("\n"),
		);
	});

	it("tells a user without credits that they need credits", async () => {
		const { bot, sent } = await setup();

		await bot.handleUpdate(startUpdate(BROKE));

		expect(sent).toHaveLength(1);
		expect(sent[0]?.payload.text).toContain("credits");
		expect(sent[0]?.payload.text).not.toContain("Hello");
	});

	it("ignores updates that have no sender", async () => {
		const { bot, sent } = await setup();

		await bot.handleUpdate({
			update_id: 5,
			channel_post: {
				message_id: 1,
				date: 0,
				chat: { id: -100, type: "channel", title: "News" },
				text: "/start",
			},
		});

		expect(sent).toHaveLength(0);
	});
});

describe("bot rate limiting", () => {
	it("keys the limit by user id", async () => {
		const { bot, rateKeys } = await setup();

		await bot.handleUpdate(startUpdate(PAYING));

		expect(rateKeys).toEqual([String(PAYING)]);
	});

	it("silently drops updates from a rate-limited user, owners included", async () => {
		const { bot, sent } = await setup({ allowRate: false });

		await bot.handleUpdate(startUpdate(OWNER));

		expect(sent).toHaveLength(0);
	});
});

describe("bot error boundary", () => {
	it("logs a failing handler with the update id and keeps running", async () => {
		const { bot, logger, sent } = await setup({
			handlers: [
				boomWith(() => {
					throw new Error("kaput");
				}),
			],
		});
		await bot.handleUpdate(boomUpdate(42));
		await bot.handleUpdate(startUpdate(OWNER, 43));

		expect(logger.error).toHaveBeenCalledWith("Update handling failed", {
			updateId: 42,
			error: "Error: kaput",
		});
		expect(sent).toHaveLength(1);
	});

	it("logs a thrown value that is not an Error", async () => {
		const { bot, logger } = await setup({
			handlers: [boomWith(() => Promise.reject("plain"))],
		});

		await bot.handleUpdate(boomUpdate(7));

		expect(logger.error).toHaveBeenCalledWith("Update handling failed", {
			updateId: 7,
			error: "plain",
		});
	});
});

const paymentComposers = () => {
	const updates = new Composer<Context>();
	updates.on("pre_checkout_query", (ctx) => ctx.answerPreCheckoutQuery(true));
	updates.on("message:successful_payment", (ctx) => ctx.reply("credited"));
	const commands = new Composer<Context>();
	commands.command("buy", (ctx) => ctx.reply("invoice"));
	return { updates, commands };
};

const preCheckout = (userId: number): Update => ({
	update_id: 20,
	pre_checkout_query: {
		id: "q",
		from: { id: userId, is_bot: false, first_name: "U" },
		currency: "XTR",
		total_amount: 100,
		invoice_payload: "pack:100",
	},
});

const successfulPayment = (userId: number): Update => ({
	update_id: 21,
	message: {
		message_id: 30,
		date: 0,
		chat: { id: userId, type: "private", first_name: "U" },
		from: { id: userId, is_bot: false, first_name: "U" },
		successful_payment: {
			currency: "XTR",
			total_amount: 100,
			invoice_payload: "pack:100",
			telegram_payment_charge_id: "c",
			provider_payment_charge_id: "",
		},
	},
});

describe("bot payments", () => {
	it("lets a user without credits run /buy", async () => {
		const { bot, sent } = await setup({ payments: paymentComposers() });

		await bot.handleUpdate(
			commandUpdate({ userId: BROKE, updateId: 1, command: "buy" }),
		);

		expect(sent.map((call) => call.payload.text)).toEqual(["invoice"]);
	});

	it("still rate limits /buy", async () => {
		const { bot, sent } = await setup({
			allowRate: false,
			payments: paymentComposers(),
		});

		await bot.handleUpdate(
			commandUpdate({ userId: BROKE, updateId: 1, command: "buy" }),
		);

		expect(sent).toHaveLength(0);
	});

	it("answers a pre-checkout query without a balance and past the rate limit", async () => {
		const { bot, sent, rateKeys } = await setup({
			allowRate: false,
			payments: paymentComposers(),
		});

		await bot.handleUpdate(preCheckout(BROKE));

		expect(sent.map((call) => call.method)).toEqual(["answerPreCheckoutQuery"]);
		expect(rateKeys).toEqual([]);
	});

	it("handles a successful payment without a balance and past the rate limit", async () => {
		const { bot, sent, rateKeys } = await setup({
			allowRate: false,
			payments: paymentComposers(),
		});

		await bot.handleUpdate(successfulPayment(BROKE));

		expect(sent.map((call) => call.payload.text)).toEqual(["credited"]);
		expect(rateKeys).toEqual([]);
	});

	it("points users without credits to /buy", async () => {
		const { bot, sent } = await setup();

		await bot.handleUpdate(startUpdate(BROKE));

		expect(sent[0]?.payload.text).toBe(NO_CREDITS_MESSAGE);
		expect(NO_CREDITS_MESSAGE).toContain("/buy");
	});
});

describe("bot environment", () => {
	it("calls the production API by default", async () => {
		const { bot, urls } = await setup();

		await bot.handleUpdate(startUpdate(PAYING));

		expect(urls).toEqual(["/bot123:abc/sendMessage"]);
	});

	it("calls the Telegram test environment when asked to", async () => {
		const { bot, urls } = await setup({ environment: "test" });

		await bot.handleUpdate(startUpdate(PAYING));

		expect(urls).toEqual(["/bot123:abc/test/sendMessage"]);
	});
});
