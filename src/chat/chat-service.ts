import { isOwner } from "../bot/access.js";
import type {
	ChatMessage,
	ClaudeClient,
	Usage,
} from "../claude/claude-client.js";
import type { Billing } from "../credits/billing.js";
import type { PremiumPass } from "../premium/premium-pass.js";
import type { QuotaUsage, RequestQuota } from "../quota/request-quota.js";
import type { HistoryStore } from "./history.js";

export const CHAT_SERVICE = Symbol("CHAT_SERVICE");

export type Plan = "free" | "premium";

export type ReplyResult =
	| { readonly kind: "reply"; readonly text: string; readonly usage: Usage }
	| { readonly kind: "too_long"; readonly maxChars: number }
	| {
			readonly kind: "limit_reached";
			readonly plan: Plan;
			readonly used: number;
			readonly limit: number;
			readonly resetsAt: Date;
	  }
	| { readonly kind: "declined" };

export type UsageResult =
	| ({ readonly kind: "quota"; readonly plan: Plan } & QuotaUsage)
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
	freeQuota,
	premiumQuota,
	premium,
	ownerIds,
	clock,
	systemPrompt,
	maxInputChars,
	historyMaxMessages,
}: {
	readonly claude: ClaudeClient;
	readonly billing: Pick<Billing, "record">;
	readonly history: HistoryStore;
	readonly freeQuota: RequestQuota;
	readonly premiumQuota: RequestQuota;
	readonly premium: Pick<PremiumPass, "isActive">;
	readonly ownerIds: readonly number[];
	readonly clock: () => Date;
	readonly systemPrompt: string;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
}): ChatService => {
	const quotaFor = async (
		userId: number,
		now: Date,
	): Promise<{ readonly plan: Plan; readonly quota: RequestQuota }> =>
		(await premium.isActive({ userId, now }))
			? { plan: "premium", quota: premiumQuota }
			: { plan: "free", quota: freeQuota };
	return {
		reply: async ({ userId, text }) => {
			if (text.length > maxInputChars)
				return { kind: "too_long", maxChars: maxInputChars };
			if (!isOwner({ ownerIds, userId })) {
				const now = clock();
				const { plan, quota } = await quotaFor(userId, now);
				const { allowed, ...window } = await quota.tryConsume({ userId, now });
				if (!allowed) return { kind: "limit_reached", plan, ...window };
			}
			const question: ChatMessage = { role: "user", content: text };
			const stored = await history.load(userId);
			const completion = await claude.complete({
				system: systemPrompt,
				messages: recentFromUser([...stored, question], historyMaxMessages),
			});
			await billing.record({ userId, usage: completion.usage });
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
			const now = clock();
			const { plan, quota } = await quotaFor(userId, now);
			return { kind: "quota", plan, ...(await quota.usage({ userId, now })) };
		},
	};
};
