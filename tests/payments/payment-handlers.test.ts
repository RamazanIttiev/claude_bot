import { Bot, type Context } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import type { BotInfo } from "../../src/bot/create-bot.js";
import type {
	CreditLedger,
	GrantPaymentResult,
} from "../../src/credits/ledger.js";
import {
	ALREADY_CREDITED_MESSAGE,
	CREDITING_FAILED_MESSAGE,
	createPaymentHandlers,
	creditedMessage,
	invoicePayload,
	PRIVATE_ONLY_MESSAGE,
	REJECTED_PAYMENT_MESSAGE,
} from "../../src/payments/payment-handlers.js";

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

const PACKS = [
	{ stars: 100, credits: 5_000n },
	{ stars: 500, credits: 25_000n },
] as const;

const commandUpdate = (
	command: string,
	chatType: "private" | "group" = "private",
): Update => ({
	update_id: 1,
	message: {
		message_id: 10,
		date: 0,
		chat:
			chatType === "private"
				? { id: 7, type: "private", first_name: "U" }
				: { id: -7, type: "group", title: "G" },
		from: { id: 7, is_bot: false, first_name: "U" },
		text: `/${command}`,
		entities: [{ type: "bot_command", offset: 0, length: command.length + 1 }],
	},
});

const preCheckoutUpdate = ({
	currency = "XTR",
	total_amount = 100,
	invoice_payload = invoicePayload(5_000n),
}: {
	currency?: string;
	total_amount?: number;
	invoice_payload?: string;
} = {}): Update => ({
	update_id: 2,
	pre_checkout_query: {
		id: "query-1",
		from: { id: 7, is_bot: false, first_name: "U" },
		currency,
		total_amount,
		invoice_payload,
	},
});

const paymentUpdate = ({
	currency = "XTR",
	total_amount = 100,
	invoice_payload = invoicePayload(5_000n),
	telegram_payment_charge_id = "charge-1",
}: {
	currency?: string;
	total_amount?: number;
	invoice_payload?: string;
	telegram_payment_charge_id?: string;
} = {}): Update => ({
	update_id: 3,
	message: {
		message_id: 11,
		date: 0,
		chat: { id: 7, type: "private", first_name: "U" },
		from: { id: 7, is_bot: false, first_name: "U" },
		successful_payment: {
			currency,
			total_amount,
			invoice_payload,
			telegram_payment_charge_id,
			provider_payment_charge_id: "",
		},
	},
});

const setup = ({
	grant = { kind: "granted", balance: 1_000_000n } as GrantPaymentResult,
	grantError,
}: {
	readonly grant?: GrantPaymentResult;
	readonly grantError?: Error;
} = {}) => {
	const ledger: Pick<CreditLedger, "grantPayment"> = {
		grantPayment: vi.fn(async () => {
			if (grantError) throw grantError;
			return grant;
		}),
	};
	const logger = { error: vi.fn() };
	const sent: { method: string; payload: Record<string, unknown> }[] = [];
	const bot = new Bot<Context>("123:abc", { botInfo });
	bot.api.config.use(async (_prev, method, payload) => {
		sent.push({ method, payload: { ...payload } });
		return {
			ok: true as const,
			result: (method === "sendMessage" || method === "sendInvoice"
				? { message_id: 500 }
				: true) as never,
		};
	});
	const handlers = createPaymentHandlers({
		packs: PACKS,
		ledger,
		logger,
		paySupportText: "support text",
		termsText: "terms text",
	});
	bot.use(handlers.updates);
	bot.use(handlers.commands);
	return { bot, ledger, logger, sent };
};

const callbackUpdate = (data: string): Update => ({
	update_id: 4,
	callback_query: {
		id: "callback-1",
		from: { id: 7, is_bot: false, first_name: "U" },
		chat_instance: "instance",
		data,
		message: {
			message_id: 12,
			date: 0,
			chat: { id: 7, type: "private", first_name: "U" },
		},
	},
});

const textUpdate = (
	text: string,
	chatType: "private" | "group" = "private",
): Update => ({
	update_id: 5,
	message: {
		message_id: 13,
		date: 0,
		chat:
			chatType === "private"
				? { id: 7, type: "private", first_name: "U" }
				: { id: -7, type: "group", title: "G" },
		from: { id: 7, is_bot: false, first_name: "U" },
		text,
	},
});

const TOP_UP_MENU = {
	chat_id: 7,
	text: "Choose a top-up:",
	reply_markup: {
		inline_keyboard: [
			[{ text: "5,000 credits — ⭐100", callback_data: "topup:5000" }],
			[{ text: "25,000 credits — ⭐500", callback_data: "topup:25000" }],
		],
	},
};

describe("/buy", () => {
	it("sends one message with a button per pack, one per row, in a private chat", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(commandUpdate("buy"));

		expect(sent).toEqual([{ method: "sendMessage", payload: TOP_UP_MENU }]);
	});

	it("refuses to sell outside a private chat", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(commandUpdate("buy", "group"));

		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ text: PRIVATE_ONLY_MESSAGE }),
			},
		]);
	});
});

describe("Top up button", () => {
	it("opens the same top-up menu as /buy", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(textUpdate("⭐ Top up"));

		expect(sent).toEqual([{ method: "sendMessage", payload: TOP_UP_MENU }]);
	});

	it("refuses outside a private chat", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(textUpdate("⭐ Top up", "group"));

		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ text: PRIVATE_ONLY_MESSAGE }),
			},
		]);
	});

	it("is matched as a whole message only", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(textUpdate("⭐ Top up please"));
		await bot.handleUpdate(textUpdate("x ⭐ Top up"));

		expect(sent).toEqual([]);
	});
});

describe("choosing a pack", () => {
	it("answers the button press and sends the invoice for that pack", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(callbackUpdate("topup:25000"));

		expect(sent).toEqual([
			{
				method: "answerCallbackQuery",
				payload: { callback_query_id: "callback-1" },
			},
			{
				method: "sendInvoice",
				payload: {
					chat_id: 7,
					title: "25,000 credits",
					description:
						"Top up 25,000 credits of balance. Each answer spends its real cost from it.",
					payload: "pack:25000",
					provider_token: "",
					currency: "XTR",
					prices: [{ label: "25,000 credits", amount: 500 }],
				},
			},
		]);
	});

	it("tells the user when the pack no longer exists, without sending an invoice", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(callbackUpdate("topup:7"));

		expect(sent).toEqual([
			{
				method: "answerCallbackQuery",
				payload: {
					callback_query_id: "callback-1",
					text: "This credit pack is no longer available. Please send /buy again.",
					show_alert: true,
				},
			},
		]);
	});

	it.each(["other", "topup:", "topup:5000x", "xtopup:5000", "topup:-5000"])(
		"ignores a button press with data %j",
		async (data) => {
			const { bot, sent } = setup();

			await bot.handleUpdate(callbackUpdate(data));

			expect(sent).toEqual([]);
		},
	);
});

describe("/paysupport and /terms", () => {
	it.each([
		["paysupport", "support text"],
		["terms", "terms text"],
	])("answers /%s with the configured text", async (command, text) => {
		const { bot, sent } = setup();

		await bot.handleUpdate(commandUpdate(command));

		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ chat_id: 7, text }),
			},
		]);
	});
});

describe("pre-checkout", () => {
	it("approves a matching Stars order", async () => {
		const { bot, sent, ledger } = setup();

		await bot.handleUpdate(preCheckoutUpdate());

		expect(sent).toEqual([
			{
				method: "answerPreCheckoutQuery",
				payload: { pre_checkout_query_id: "query-1", ok: true },
			},
		]);
		expect(ledger.grantPayment).not.toHaveBeenCalled();
	});

	it.each([
		["another currency", { currency: "USD" }],
		["an unknown payload", { invoice_payload: "pack:7" }],
		["a foreign payload", { invoice_payload: "whatever" }],
		["a price that does not match the pack", { total_amount: 99 }],
	])("declines %s with a reason", async (_name, overrides) => {
		const { bot, sent } = setup();

		await bot.handleUpdate(preCheckoutUpdate(overrides));

		expect(sent).toEqual([
			{
				method: "answerPreCheckoutQuery",
				payload: {
					pre_checkout_query_id: "query-1",
					ok: false,
					error_message: expect.stringMatching(/./),
				},
			},
		]);
	});
});

describe("payment messages", () => {
	it("keeps the repeat-payment text stable", () => {
		expect(ALREADY_CREDITED_MESSAGE).toBe(
			"This payment was already credited. Thank you!",
		);
	});

	it("keeps the rejected-payment text stable and pointing to /paysupport", () => {
		expect(REJECTED_PAYMENT_MESSAGE).toBe(
			"Your payment was received but does not match any credit pack, so no credits were added. Please contact support with /paysupport.",
		);
	});

	it("tells users to top up in a private chat", () => {
		expect(PRIVATE_ONLY_MESSAGE).toBe(
			"Please top up in a private chat with me.",
		);
	});

	it("keeps the crediting-failed text stable and pointing to /paysupport", () => {
		expect(CREDITING_FAILED_MESSAGE).toBe(
			"Your payment was received but crediting failed. Please contact support with /paysupport.",
		);
	});
});

describe("credited message", () => {
	it("tells the user the credits they added and their new balance", () => {
		expect(creditedMessage({ credits: 5_000n, balance: 12_345n })).toBe(
			"Thank you! Added 5,000 credits. Your balance: 12,345 credits.",
		);
	});
});

describe("successful payment", () => {
	it("credits the pack once Telegram reports the payment", async () => {
		const { bot, sent, ledger } = setup();

		await bot.handleUpdate(paymentUpdate());

		expect(ledger.grantPayment).toHaveBeenCalledWith({
			userId: 7,
			chargeId: "charge-1",
			stars: 100,
			credits: 5_000n,
			payload: "pack:5000",
		});
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					chat_id: 7,
					text: creditedMessage({
						credits: 5_000n,
						balance: 1_000_000n,
					}),
				}),
			},
		]);
	});

	it("grants the pack the payload names, not an amount from elsewhere", async () => {
		const { bot, ledger } = setup();

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: 500,
				invoice_payload: invoicePayload(25_000n),
			}),
		);

		expect(ledger.grantPayment).toHaveBeenCalledWith(
			expect.objectContaining({ stars: 500, credits: 25_000n }),
		);
	});

	it("says so when the payment was already credited", async () => {
		const { bot, sent } = setup({ grant: { kind: "duplicate" } });

		await bot.handleUpdate(paymentUpdate());

		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({ text: ALREADY_CREDITED_MESSAGE }),
			},
		]);
	});

	it.each([
		["another currency", { currency: "USD" }],
		["an unknown payload", { invoice_payload: "pack:7" }],
		["an amount that does not match the pack", { total_amount: 99 }],
	])(
		"grants nothing for %s but logs the charge for reconciliation",
		async (_name, overrides) => {
			const { bot, sent, ledger, logger } = setup();

			await bot.handleUpdate(paymentUpdate(overrides));

			expect(ledger.grantPayment).not.toHaveBeenCalled();
			expect(logger.error).toHaveBeenCalledWith(
				"Payment matches no configured pack",
				expect.objectContaining({ userId: 7, chargeId: "charge-1" }),
			);
			expect(sent).toEqual([
				{
					method: "sendMessage",
					payload: expect.objectContaining({
						text: `${REJECTED_PAYMENT_MESSAGE} Payment id: charge-1`,
					}),
				},
			]);
		},
	);

	it("logs and tells the user when crediting fails, without losing the charge id", async () => {
		const { bot, sent, logger } = setup({ grantError: new Error("db down") });

		await bot.handleUpdate(paymentUpdate());

		expect(logger.error).toHaveBeenCalledWith(
			"Crediting a paid order failed",
			expect.objectContaining({
				userId: 7,
				chargeId: "charge-1",
				stars: 100,
				payload: "pack:5000",
				error: expect.stringContaining("db down"),
			}),
		);
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					text: `${CREDITING_FAILED_MESSAGE} Payment id: charge-1`,
				}),
			},
		]);
	});
});
