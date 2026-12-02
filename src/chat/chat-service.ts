import { isOwner } from "../bot/access.js";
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
	reply(input: {
		userId: number;
		text: string;
		onText?: (textSoFar: string) => void;
	}): Promise<ReplyResult>;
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
	ownerIds,
	clock,
	systemPrompt,
	maxInputChars,
	historyMaxMessages,
	freeHistoryMaxMessages,
}: {
	readonly claude: ClaudeClient;
	readonly billing: Pick<Billing, "record">;
	readonly history: HistoryStore;
	readonly quota: RequestQuota;
	readonly balances: Pick<CreditLedger, "balanceOf">;
	readonly ownerIds: readonly number[];
	readonly clock: () => Date;
	readonly systemPrompt: string;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
	readonly freeHistoryMaxMessages: number;
}): ChatService => {
	const tierFor = async (
		userId: number,
	): Promise<
		| { readonly kind: "run"; readonly tier: Tier }
		| Extract<ReplyResult, { kind: "top_up_needed" }>
	> => {
		if (isOwner({ ownerIds, userId })) return { kind: "run", tier: "paid" };
		if ((await balances.balanceOf(userId)) > 0n)
			return { kind: "run", tier: "paid" };
		const { allowed, ...window } = await quota.tryConsume({
			userId,
			now: clock(),
		});
		if (allowed) return { kind: "run", tier: "free" };
		return { kind: "top_up_needed", ...window };
	};
	return {
		reply: async ({ userId, text, onText }) => {
			if (text.length > maxInputChars)
				return { kind: "too_long", maxChars: maxInputChars };
			const route = await tierFor(userId);
			if (route.kind === "top_up_needed") return route;
			const { tier } = route;
			const question: ChatMessage = { role: "user", content: text };
			const stored = await history.load(userId);
			const completion = await claude.complete({
				tier: tier,
				system: systemPrompt,
				messages: recentFromUser(
					[...stored, question],
					tier === "free" ? freeHistoryMaxMessages : historyMaxMessages,
				),
				...(onText && { onText }),
			});
			await billing.record({
				userId,
				usage: completion.usage,
				tier: tier,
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
