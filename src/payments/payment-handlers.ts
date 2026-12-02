import { Composer, type Context, InlineKeyboard } from "grammy";
import type { BotLogger } from "../bot/create-bot.js";
import { describeError } from "../bot/describe-error.js";
import type { Pack } from "../config/env.js";
import { formatCredits } from "../credits/format-credits.js";
import type { CreditLedger } from "../credits/ledger.js";
import { messages } from "../messages/catalog.js";

const STARS_CURRENCY = "XTR";
const TOP_UP_DATA = /^topup:\d+$/;

export const PRIVATE_ONLY_MESSAGE = "Please top up in a private chat with me.";
export const ALREADY_CREDITED_MESSAGE =
	"This payment was already credited. Thank you!";
export const REJECTED_PAYMENT_MESSAGE =
	"Your payment was received but does not match any credit pack, so no credits were added. Please contact support with /paysupport.";
export const CREDITING_FAILED_MESSAGE =
	"Your payment was received but crediting failed. Please contact support with /paysupport.";
const DECLINED_ORDER_MESSAGE =
	"This credit pack is no longer available. Please send /buy again.";

const topUpData = (credits: bigint): string => `topup:${credits}`;

export const invoicePayload = (credits: bigint): string => `pack:${credits}`;

export const creditedMessage = ({
	credits,
	balance,
}: {
	readonly credits: bigint;
	readonly balance: bigint;
}): string =>
	`Thank you! Added ${formatCredits(credits)} credits. Your balance: ${formatCredits(balance)} credits.`;

type Order = {
	readonly currency: string;
	readonly total_amount: number;
	readonly invoice_payload: string;
};

export const createPaymentHandlers = ({
	packs,
	ledger,
	logger,
	paySupportText,
	termsText,
}: {
	readonly packs: readonly Pack[];
	readonly ledger: Pick<CreditLedger, "grantPayment">;
	readonly logger: BotLogger;
	readonly paySupportText: string;
	readonly termsText: string;
}): {
	readonly updates: Composer<Context>;
	readonly commands: Composer<Context>;
	readonly sendTopUpMenu: (ctx: Context) => Promise<void>;
} => {
	const packFor = (order: Order): Pack | undefined =>
		order.currency === STARS_CURRENCY
			? packs.find(
					(pack) =>
						invoicePayload(pack.credits) === order.invoice_payload &&
						pack.stars === order.total_amount,
				)
			: undefined;

	const updates = new Composer<Context>();

	updates.on("pre_checkout_query", (ctx) =>
		packFor(ctx.preCheckoutQuery)
			? ctx.answerPreCheckoutQuery(true)
			: ctx.answerPreCheckoutQuery(false, {
					error_message: DECLINED_ORDER_MESSAGE,
				}),
	);

	updates.on("message:successful_payment", async (ctx) => {
		const payment = ctx.message.successful_payment;
		const chargeId = payment.telegram_payment_charge_id;
		const context = {
			userId: ctx.from.id,
			chargeId,
			stars: payment.total_amount,
			payload: payment.invoice_payload,
		};
		const pack = packFor(payment);
		if (!pack) {
			logger.error("Payment matches no configured pack", context);
			await ctx.reply(`${REJECTED_PAYMENT_MESSAGE} Payment id: ${chargeId}`);
			return;
		}
		const result = await ledger
			.grantPayment({ ...context, credits: pack.credits })
			.catch((error: unknown) => {
				logger.error("Crediting a paid order failed", {
					...context,
					error: describeError(error),
				});
				return undefined;
			});
		if (!result) {
			await ctx.reply(`${CREDITING_FAILED_MESSAGE} Payment id: ${chargeId}`);
			return;
		}
		await ctx.reply(
			result.kind === "duplicate"
				? ALREADY_CREDITED_MESSAGE
				: creditedMessage({
						credits: pack.credits,
						balance: result.balance,
					}),
		);
	});

	const commands = new Composer<Context>();

	const sendInvoice = async (ctx: Context, pack: Pack): Promise<void> => {
		const label = `${formatCredits(pack.credits)} credits`;
		await ctx.replyWithInvoice(
			label,
			`Top up ${formatCredits(pack.credits)} credits of balance. Each answer spends its real cost from it.`,
			invoicePayload(pack.credits),
			STARS_CURRENCY,
			[{ label, amount: pack.stars }],
			{ provider_token: "" },
		);
	};

	const sendTopUpMenu = async (ctx: Context): Promise<void> => {
		if (ctx.chat?.type !== "private") {
			await ctx.reply(PRIVATE_ONLY_MESSAGE);
			return;
		}
		await ctx.reply(messages.topUp.choose, {
			reply_markup: InlineKeyboard.from(
				packs.map((pack) => [
					InlineKeyboard.text(
						messages.topUp.button({
							credits: formatCredits(pack.credits),
							stars: pack.stars,
						}),
						topUpData(pack.credits),
					),
				]),
			),
		});
	};

	commands.command("buy", sendTopUpMenu);
	commands.hears(messages.buttons.topUp, sendTopUpMenu);

	commands.callbackQuery(TOP_UP_DATA, async (ctx) => {
		const pack = packs.find(
			(candidate) => topUpData(candidate.credits) === ctx.callbackQuery.data,
		);
		if (!pack) {
			await ctx.answerCallbackQuery({
				text: DECLINED_ORDER_MESSAGE,
				show_alert: true,
			});
			return;
		}
		await ctx.answerCallbackQuery();
		await sendInvoice(ctx, pack);
	});

	commands.command("paysupport", (ctx) => ctx.reply(paySupportText));
	commands.command("terms", (ctx) => ctx.reply(termsText));

	return { updates, commands, sendTopUpMenu };
};
