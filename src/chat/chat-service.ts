import { isOwner } from "../bot/access.js";
import type { BotLogger } from "../bot/create-bot.js";
import { describeError } from "../bot/describe-error.js";
import type {
	ChatMessage,
	ClaudeClient,
	Usage,
} from "../claude/claude-client.js";
import type { Billing, Tier } from "../credits/billing.js";
import type { CreditLedger } from "../credits/ledger.js";
import type { QuotaUsage, RequestQuota } from "../quota/request-quota.js";
import type { HistoryStore } from "./history.js";

export const CHAT_SERVICE = Symbol("CHAT_SERVICE");

export type ReplyResult =
	| { readonly kind: "reply"; readonly text: string; readonly usage: Usage }
	| { readonly kind: "too_long"; readonly maxChars: number }
	| {
			readonly kind: "top_up_needed";
			readonly used: number;
			readonly limit: number;
			readonly resetsAt: Date;
	  }
	| { readonly kind: "declined" };

export type UsageResult =
	| ({ readonly kind: "quota"; readonly balance: bigint } & QuotaUsage)
	| { readonly kind: "unlimited" };

export type ChatService = {
	usage(userId: number): Promise<UsageResult>;
	reply(input: { userId: number; text: string }): Promise<ReplyResult>;
	clear(userId: number): Promise<void>;
};

const recentFromUser = (
	messages: readonly ChatMessage[],
	cap: number,
): readonly ChatMessage[] => {
	const tail = messages.slice(-cap);
	const firstUser = tail.findIndex((message) => message.role === "user");
	return tail.slice(firstUser);
};

export const createChatService = ({
	claude,
	billing,
	history,
	quota,
	balances,
	logger,
	ownerIds,
	clock,
	systemPrompt,
	maxInputChars,
	historyMaxMessages,
	freeHistoryMaxMessages,
}: {
	readonly claude: ClaudeClient;
	readonly billing: Pick<Billing, "record" | "reserve" | "settle" | "release">;
	readonly history: HistoryStore;
	readonly quota: RequestQuota;
	readonly balances: Pick<CreditLedger, "balanceOf">;
	readonly logger: BotLogger;
	readonly ownerIds: readonly number[];
	readonly clock: () => Date;
	readonly systemPrompt: string;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
	readonly freeHistoryMaxMessages: number;
}): ChatService => {
	type Route =
		| {
				readonly tier: Tier;
				readonly reserved: bigint;
				readonly messages: readonly ChatMessage[];
		  }
		| Extract<ReplyResult, { kind: "top_up_needed" }>;

	const routeFor = async ({
		userId,
		conversation,
	}: {
		readonly userId: number;
		readonly conversation: readonly ChatMessage[];
	}): Promise<Route> => {
		const paidMessages = recentFromUser(conversation, historyMaxMessages);
		if (isOwner({ ownerIds, userId }))
			return { tier: "paid", reserved: 0n, messages: paidMessages };
		const reserved = await billing.reserve({
			userId,
			inputChars: paidMessages.reduce(
				(total, message) => total + message.content.length,
				systemPrompt.length,
			),
		});
		if (reserved > 0n)
			return { tier: "paid", reserved, messages: paidMessages };
		const { allowed, ...window } = await quota.tryConsume({
			userId,
			now: clock(),
		});
		if (!allowed) return { kind: "top_up_needed", ...window };
		return {
			tier: "free",
			reserved: 0n,
			messages: recentFromUser(conversation, freeHistoryMaxMessages),
		};
	};

	const bill = ({
		userId,
		usage,
		tier,
		reserved,
	}: {
		readonly userId: number;
		readonly usage: Usage;
		readonly tier: Tier;
		readonly reserved: bigint;
	}): Promise<void> =>
		reserved > 0n
			? billing.settle({ userId, usage, reserved })
			: billing.record({ userId, usage, tier });

	const giveBack = async ({
		userId,
		reserved,
	}: {
		readonly userId: number;
		readonly reserved: bigint;
	}): Promise<void> => {
		if (reserved === 0n) return;
		await billing.release({ userId, reserved }).catch((error: unknown) => {
			logger.error("Giving back a held reservation failed", {
				userId,
				reserved: String(reserved),
				error: describeError(error),
			});
		});
	};

	return {
		reply: async ({ userId, text }) => {
			if (text.length > maxInputChars)
				return { kind: "too_long", maxChars: maxInputChars };
			const question: ChatMessage = { role: "user", content: text };
			const route = await routeFor({
				userId,
				conversation: [...(await history.load(userId)), question],
			});
			if ("kind" in route) return route;
			const { tier, reserved, messages } = route;
			const completion = await claude
				.complete({ tier, system: systemPrompt, messages })
				.catch(async (error: unknown) => {
					await giveBack({ userId, reserved });
					throw error;
				});
			await bill({
				userId,
				usage: completion.usage,
				tier,
				reserved,
			}).catch(async (error: unknown) => {
				await giveBack({ userId, reserved });
				throw error;
			});
			if (completion.stopReason === "refusal" || completion.text === "")
				return { kind: "declined" };
			await history.append(userId, [
				question,
				{ role: "assistant", content: completion.text },
			]);
			return { kind: "reply", text: completion.text, usage: completion.usage };
		},
		clear: (userId) => history.clear(userId),
		usage: async (userId) => {
			if (isOwner({ ownerIds, userId })) return { kind: "unlimited" };
			const [window, balance] = await Promise.all([
				quota.usage({ userId, now: clock() }),
				balances.balanceOf(userId),
			]);
			return { kind: "quota", balance, ...window };
		},
	};
};
