import { Composer, type Context } from "grammy";
import type { BotLogger } from "../bot/create-bot.js";
import { describeError } from "../bot/describe-error.js";
import type { Pack } from "../config/env.js";
import type { CreditLedger } from "../credits/ledger.js";
import type { PremiumPass } from "../premium/premium-pass.js";

const STARS_CURRENCY = "XTR";

export const PRIVATE_ONLY_MESSAGE =
	"Please buy credits in a private chat with me.";
export const ALREADY_CREDITED_MESSAGE =
	"This payment was already credited. Thank you!";
export const REJECTED_PAYMENT_MESSAGE =
	"Your payment was received but does not match any credit pack, so no credits were added. Please contact support with /paysupport.";
export const CREDITING_FAILED_MESSAGE =
	"Your payment was received but crediting failed. Please contact support with /paysupport.";
const DECLINED_ORDER_MESSAGE =
	"This credit pack is no longer available. Please send /buy again.";

export const PREMIUM_PAYLOAD = "premium:30d";
export const PREMIUM_FAILED_MESSAGE =
	"Your payment was received but activating Premium failed. Please contact support with /paysupport.";
const PREMIUM_TITLE = "Premium, 30 days";

export const premiumGrantedMessage = (expiresAt: Date): string =>
	`Thank you! Premium is active until ${expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`;

export const invoicePayload = (stars: number): string => `pack:${stars}`;

export const creditedMessage = ({
	credits,
	balance,
}: {
	readonly credits: bigint;
	readonly balance: bigint;
}): string => `Thank you! Added ${credits} credits. Your balance: ${balance}.`;

type Order = {
	readonly currency: string;
	readonly total_amount: number;
	readonly invoice_payload: string;
};

export const createPaymentHandlers = ({
	packs,
	ledger,
	premium,
	premiumStars,
	clock,
	logger,
	paySupportText,
	termsText,
}: {
	readonly packs: readonly Pack[];
	readonly ledger: Pick<CreditLedger, "grantPayment">;
	readonly premium: Pick<PremiumPass, "grant">;
	readonly premiumStars: number;
	readonly clock: () => Date;
	readonly logger: BotLogger;
	readonly paySupportText: string;
	readonly termsText: string;
}): {
	readonly updates: Composer<Context>;
	readonly commands: Composer<Context>;
} => {
	const packFor = (order: Order): Pack | undefined =>
		order.currency === STARS_CURRENCY
			? packs.find(
					(pack) =>
						invoicePayload(pack.stars) === order.invoice_payload &&
						pack.stars === order.total_amount,
				)
			: undefined;

	const isPremiumOrder = (order: Order): boolean =>
		order.currency === STARS_CURRENCY &&
		order.invoice_payload === PREMIUM_PAYLOAD &&
		order.total_amount === premiumStars;

	const updates = new Composer<Context>();

	updates.on("pre_checkout_query", (ctx) =>
		isPremiumOrder(ctx.preCheckoutQuery) || packFor(ctx.preCheckoutQuery)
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
		if (isPremiumOrder(payment)) {
			const granted = await premium
				.grant({
					userId: context.userId,
					chargeId,
					stars: context.stars,
					payload: context.payload,
					now: clock(),
				})
				.catch((error: unknown) => {
					logger.error("Granting Premium for a paid order failed", {
						...context,
						error: describeError(error),
					});
					return undefined;
				});
			if (!granted) {
				await ctx.reply(`${PREMIUM_FAILED_MESSAGE} Payment id: ${chargeId}`);
				return;
			}
			await ctx.reply(
				granted.kind === "duplicate"
					? ALREADY_CREDITED_MESSAGE
					: premiumGrantedMessage(granted.expiresAt),
			);
			return;
		}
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
				: creditedMessage({ credits: pack.credits, balance: result.balance }),
		);
	});

	const commands = new Composer<Context>();

	commands.command("buy", async (ctx) => {
		if (ctx.chat.type !== "private") {
			await ctx.reply(PRIVATE_ONLY_MESSAGE);
			return;
		}
		await ctx.replyWithInvoice(
			PREMIUM_TITLE,
			`30 days of Premium: a daily request limit instead of the weekly one. Costs ${premiumStars} Telegram Stars. It does not renew by itself.`,
			PREMIUM_PAYLOAD,
			STARS_CURRENCY,
			[{ label: PREMIUM_TITLE, amount: premiumStars }],
			{ provider_token: "" },
		);
	});

	commands.command("paysupport", (ctx) => ctx.reply(paySupportText));
	commands.command("terms", (ctx) => ctx.reply(termsText));

	return { updates, commands };
};
