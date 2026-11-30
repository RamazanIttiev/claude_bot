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
	PREMIUM_FAILED_MESSAGE,
	PREMIUM_PAYLOAD,
	PRIVATE_ONLY_MESSAGE,
	premiumGrantedMessage,
	REJECTED_PAYMENT_MESSAGE,
} from "../../src/payments/payment-handlers.js";
import type {
	PremiumGrantResult,
	PremiumPass,
} from "../../src/premium/premium-pass.js";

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
	{ stars: 100, credits: 1_000_000n },
	{ stars: 500, credits: 6_000_000n },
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
	invoice_payload = invoicePayload(100),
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
	invoice_payload = invoicePayload(100),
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

const PREMIUM_STARS = 250;
const NOW = new Date("2026-12-02T10:00:00Z");
const EXPIRES = new Date("2027-01-01T10:00:00Z");

const setup = ({
	premiumGrant = { kind: "granted", expiresAt: EXPIRES } as PremiumGrantResult,
	premiumGrantError,
	grant = { kind: "granted", balance: 1_000_000n } as GrantPaymentResult,
	grantError,
}: {
	readonly premiumGrant?: PremiumGrantResult;
	readonly premiumGrantError?: Error;
	readonly grant?: GrantPaymentResult;
	readonly grantError?: Error;
} = {}) => {
	const ledger: Pick<CreditLedger, "grantPayment"> = {
		grantPayment: vi.fn(async () => {
			if (grantError) throw grantError;
			return grant;
		}),
	};
	const premium: Pick<PremiumPass, "grant"> = {
		grant: vi.fn(async () => {
			if (premiumGrantError) throw premiumGrantError;
			return premiumGrant;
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
		premium,
		premiumStars: PREMIUM_STARS,
		clock: () => NOW,
		logger,
		paySupportText: "support text",
		termsText: "terms text",
	});
	bot.use(handlers.updates);
	bot.use(handlers.commands);
	return { bot, ledger, premium, logger, sent };
};

describe("/buy", () => {
	it("sends one Premium Stars invoice in a private chat", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(commandUpdate("buy"));

		expect(sent).toEqual([
			{
				method: "sendInvoice",
				payload: {
					chat_id: 7,
					title: "Premium, 30 days",
					description:
						"30 days of Premium: a daily request limit instead of the weekly one. Costs 250 Telegram Stars. It does not renew by itself.",
					payload: PREMIUM_PAYLOAD,
					provider_token: "",
					currency: "XTR",
					prices: [{ label: "Premium, 30 days", amount: 250 }],
				},
			},
		]);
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

describe("Premium checkout", () => {
	it("approves a pre-checkout query that matches the Premium invoice", async () => {
		const { bot, sent } = setup();

		await bot.handleUpdate(
			preCheckoutUpdate({
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
			}),
		);

		expect(sent).toEqual([
			{
				method: "answerPreCheckoutQuery",
				payload: { pre_checkout_query_id: "query-1", ok: true },
			},
		]);
	});

	it.each([
		["a different amount", { total_amount: 1 }],
		["a different currency", { currency: "USD" }],
	])("declines a Premium pre-checkout query with %s", async (_name, change) => {
		const { bot, sent } = setup();

		await bot.handleUpdate(
			preCheckoutUpdate({
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
				...change,
			}),
		);

		expect(sent[0]?.payload).toMatchObject({ ok: false });
	});

	it("grants Premium for a matching payment and tells the user until when", async () => {
		const { bot, premium, ledger, sent } = setup();

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
				telegram_payment_charge_id: "charge-9",
			}),
		);

		expect(premium.grant).toHaveBeenCalledExactlyOnceWith({
			userId: 7,
			chargeId: "charge-9",
			stars: PREMIUM_STARS,
			payload: PREMIUM_PAYLOAD,
			now: NOW,
		});
		expect(ledger.grantPayment).not.toHaveBeenCalled();
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					text: premiumGrantedMessage(EXPIRES),
				}),
			},
		]);
		expect(premiumGrantedMessage(EXPIRES)).toBe(
			"Thank you! Premium is active until 2027-01-01 10:00 UTC.",
		);
	});

	it("says a repeated payment was already handled", async () => {
		const { bot, sent } = setup({ premiumGrant: { kind: "duplicate" } });

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
			}),
		);

		expect(sent[0]?.payload).toMatchObject({
			text: ALREADY_CREDITED_MESSAGE,
		});
	});

	it("logs and points to support when the grant fails", async () => {
		const { bot, logger, sent } = setup({
			premiumGrantError: new Error("db down"),
		});

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
				telegram_payment_charge_id: "charge-9",
			}),
		);

		expect(logger.error).toHaveBeenCalledExactlyOnceWith(
			"Granting Premium for a paid order failed",
			{
				userId: 7,
				chargeId: "charge-9",
				stars: PREMIUM_STARS,
				payload: PREMIUM_PAYLOAD,
				error: "Error: db down",
			},
		);
		expect(sent[0]?.payload).toMatchObject({
			text: `${PREMIUM_FAILED_MESSAGE} Payment id: charge-9`,
		});
	});

	it("does not grant Premium for a payment with the wrong amount", async () => {
		const { bot, premium, logger } = setup();

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: 1,
				invoice_payload: PREMIUM_PAYLOAD,
			}),
		);

		expect(premium.grant).not.toHaveBeenCalled();
		expect(logger.error).toHaveBeenCalled();
	});

	it("declines a pre-checkout and grants nothing when only the Premium price matches another payload", async () => {
		const { bot, premium, sent } = setup();

		await bot.handleUpdate(
			preCheckoutUpdate({ total_amount: PREMIUM_STARS, invoice_payload: "x" }),
		);
		await bot.handleUpdate(
			paymentUpdate({ total_amount: PREMIUM_STARS, invoice_payload: "x" }),
		);

		expect(sent[0]?.payload).toMatchObject({ ok: false });
		expect(premium.grant).not.toHaveBeenCalled();
	});

	it("does not grant Premium for a payment in another currency", async () => {
		const { bot, premium } = setup();

		await bot.handleUpdate(
			paymentUpdate({
				currency: "USD",
				total_amount: PREMIUM_STARS,
				invoice_payload: PREMIUM_PAYLOAD,
			}),
		);

		expect(premium.grant).not.toHaveBeenCalled();
	});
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

describe("successful payment", () => {
	it("credits the pack once Telegram reports the payment", async () => {
		const { bot, sent, ledger } = setup();

		await bot.handleUpdate(paymentUpdate());

		expect(ledger.grantPayment).toHaveBeenCalledWith({
			userId: 7,
			chargeId: "charge-1",
			stars: 100,
			credits: 1_000_000n,
			payload: "pack:100",
		});
		expect(sent).toEqual([
			{
				method: "sendMessage",
				payload: expect.objectContaining({
					chat_id: 7,
					text: creditedMessage({ credits: 1_000_000n, balance: 1_000_000n }),
				}),
			},
		]);
	});

	it("grants the pack the payload names, not an amount from elsewhere", async () => {
		const { bot, ledger } = setup();

		await bot.handleUpdate(
			paymentUpdate({
				total_amount: 500,
				invoice_payload: invoicePayload(500),
			}),
		);

		expect(ledger.grantPayment).toHaveBeenCalledWith(
			expect.objectContaining({ stars: 500, credits: 6_000_000n }),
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
				payload: "pack:100",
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
