import { isOwner } from "../bot/access.js";
import type {
	ChatMessage,
	ClaudeClient,
	Usage,
} from "../claude/claude-client.js";
import type { Billing } from "../credits/billing.js";
import type { QuotaUsage, RequestQuota } from "../quota/request-quota.js";
import type { HistoryStore } from "./history.js";

export const CHAT_SERVICE = Symbol("CHAT_SERVICE");

export type ReplyResult =
	| { readonly kind: "reply"; readonly text: string; readonly usage: Usage }
	| { readonly kind: "too_long"; readonly maxChars: number }
	| {
			readonly kind: "limit_reached";
			readonly used: number;
			readonly limit: number;
			readonly resetsAt: Date;
	  }
	| { readonly kind: "declined" };

export type UsageResult =
	| ({ readonly kind: "quota" } & QuotaUsage)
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
	ownerIds,
	clock,
	systemPrompt,
	maxInputChars,
	historyMaxMessages,
}: {
	readonly claude: ClaudeClient;
	readonly billing: Pick<Billing, "record">;
	readonly history: HistoryStore;
	readonly quota: RequestQuota;
	readonly ownerIds: readonly number[];
	readonly clock: () => Date;
	readonly systemPrompt: string;
	readonly maxInputChars: number;
	readonly historyMaxMessages: number;
}): ChatService => ({
	reply: async ({ userId, text }) => {
		if (text.length > maxInputChars)
			return { kind: "too_long", maxChars: maxInputChars };
		if (!isOwner({ ownerIds, userId })) {
			const { allowed, ...window } = await quota.tryConsume({
				userId,
				now: clock(),
			});
			if (!allowed) return { kind: "limit_reached", ...window };
		}
		const question: ChatMessage = { role: "user", content: text };
		const stored = await history.load(userId);
		const completion = await claude.complete({
			system: systemPrompt,
			messages: recentFromUser([...stored, question], historyMaxMessages),
		});
		await billing.record({ userId, usage: completion.usage, tier: "paid" });
		if (completion.stopReason === "refusal" || completion.text === "")
			return { kind: "declined" };
		await history.append(userId, [
			question,
			{ role: "assistant", content: completion.text },
		]);
		return { kind: "reply", text: completion.text, usage: completion.usage };
	},
	clear: (userId) => history.clear(userId),
	usage: async (userId) =>
		isOwner({ ownerIds, userId })
			? { kind: "unlimited" }
			: { kind: "quota", ...(await quota.usage({ userId, now: clock() })) },
});
