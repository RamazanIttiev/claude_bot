import { describe, expect, it, vi } from "vitest";
import { createChatService } from "../../src/chat/chat-service.js";
import { createInMemoryHistory } from "../../src/chat/history.js";
import type {
	ClaudeClient,
	Completion,
	CompletionRequest,
} from "../../src/claude/claude-client.js";
import type { Billing } from "../../src/credits/billing.js";
import type { PremiumPass } from "../../src/premium/premium-pass.js";
import type {
	QuotaResult,
	RequestQuota,
} from "../../src/quota/request-quota.js";

const NOW = new Date("2026-12-02T10:00:00Z");
const RESETS_AT = new Date("2026-12-07T00:00:00Z");
const TOMORROW = new Date("2026-12-03T00:00:00Z");
const allowed: QuotaResult = {
	allowed: true,
	used: 1,
	limit: 50,
	resetsAt: RESETS_AT,
};

const completion = (overrides: Partial<Completion> = {}): Completion => ({
	text: "answer",
	stopReason: "end_turn",
	usage: {
		inputTokens: 1,
		outputTokens: 2,
		cacheCreationInputTokens: 0,
		cacheReadInputTokens: 0,
	},
	...overrides,
});

const setup = ({
	maxInputChars = 20,
	historyMaxMessages = 4,
	reply = completion(),
	recordFails = false,
	quotaResult = allowed,
	ownerIds = [],
	premiumActive = false,
}: {
	maxInputChars?: number;
	historyMaxMessages?: number;
	reply?: Completion;
	recordFails?: boolean;
	quotaResult?: QuotaResult;
	ownerIds?: readonly number[];
	premiumActive?: boolean;
} = {}) => {
	const complete = vi.fn<ClaudeClient["complete"]>(async () => reply);
	const history = createInMemoryHistory();
	const record = vi.fn<Billing["record"]>(async () => {
		if (recordFails) throw new Error("ledger down");
	});
	const tryConsume = vi.fn<RequestQuota["tryConsume"]>(async () => quotaResult);
	const usage = vi.fn<RequestQuota["usage"]>(async () => ({
		used: 4,
		limit: 50,
		resetsAt: RESETS_AT,
	}));
	const premiumTryConsume = vi.fn<RequestQuota["tryConsume"]>(
		async () => quotaResult,
	);
	const premiumUsage = vi.fn<RequestQuota["usage"]>(async () => ({
		used: 7,
		limit: 50,
		resetsAt: TOMORROW,
	}));
	const isActive = vi.fn<PremiumPass["isActive"]>(async () => premiumActive);
	const chat = createChatService({
		claude: { complete },
		billing: { record },
		history,
		freeQuota: { tryConsume, usage },
		premiumQuota: { tryConsume: premiumTryConsume, usage: premiumUsage },
		premium: { isActive },
		ownerIds,
		clock: () => NOW,
		systemPrompt: "SYS",
		maxInputChars,
		historyMaxMessages,
	});
	const lastRequest = (): CompletionRequest => {
		const call = complete.mock.calls.at(-1);
		if (!call) throw new Error("claude was not called");
		return call[0];
	};
	return {
		chat,
		history,
		complete,
		record,
		tryConsume,
		usage,
		premiumTryConsume,
		premiumUsage,
		isActive,
		lastRequest,
	};
};

describe("chat service", () => {
	it("sends the system prompt and the user text, and returns the answer with usage", async () => {
		const { chat, lastRequest } = setup();

		const result = await chat.reply({ userId: 1, text: "hi" });

		expect(result).toEqual({
			kind: "reply",
			text: "answer",
			usage: completion().usage,
		});
		expect(lastRequest()).toEqual({
			system: "SYS",
			messages: [{ role: "user", content: "hi" }],
		});
	});

	it("remembers the exchange for the next question", async () => {
		const { chat, lastRequest } = setup();

		await chat.reply({ userId: 1, text: "first" });
		await chat.reply({ userId: 1, text: "second" });

		expect(lastRequest().messages).toEqual([
			{ role: "user", content: "first" },
			{ role: "assistant", content: "answer" },
			{ role: "user", content: "second" },
		]);
	});

	it("keeps conversations of different users apart", async () => {
		const { chat, lastRequest } = setup();

		await chat.reply({ userId: 1, text: "mine" });
		await chat.reply({ userId: 2, text: "yours" });

		expect(lastRequest().messages).toEqual([
			{ role: "user", content: "yours" },
		]);
	});

	it("accepts input of exactly the maximum length", async () => {
		const { chat } = setup({ maxInputChars: 5 });

		const result = await chat.reply({ userId: 1, text: "12345" });

		expect(result.kind).toBe("reply");
	});

	it("rejects over-long input without calling Claude or storing it", async () => {
		const { chat, complete, history } = setup({ maxInputChars: 5 });

		const result = await chat.reply({ userId: 1, text: "123456" });

		expect(result).toEqual({ kind: "too_long", maxChars: 5 });
		expect(complete).not.toHaveBeenCalled();
		expect(await history.load(1)).toEqual([]);
	});

	it("counts one request for the user at the current time before asking Claude", async () => {
		const { chat, tryConsume } = setup();

		await chat.reply({ userId: 5, text: "hi" });

		expect(tryConsume).toHaveBeenCalledExactlyOnceWith({
			userId: 5,
			now: NOW,
		});
	});

	it("stops a user who is over the weekly limit without calling Claude, billing or storing the message", async () => {
		const refused: QuotaResult = {
			allowed: false,
			used: 50,
			limit: 50,
			resetsAt: RESETS_AT,
		};
		const { chat, complete, record, history } = setup({ quotaResult: refused });

		const result = await chat.reply({ userId: 1, text: "hi" });

		expect(result).toEqual({
			kind: "limit_reached",
			plan: "free",
			used: 50,
			limit: 50,
			resetsAt: RESETS_AT,
		});
		expect(complete).not.toHaveBeenCalled();
		expect(record).not.toHaveBeenCalled();
		expect(await history.load(1)).toEqual([]);
	});

	it("does not count a message that is too long", async () => {
		const { chat, tryConsume } = setup({ maxInputChars: 5 });

		await chat.reply({ userId: 1, text: "123456" });

		expect(tryConsume).not.toHaveBeenCalled();
	});

	it("lets an owner chat without counting requests", async () => {
		const refused: QuotaResult = {
			allowed: false,
			used: 50,
			limit: 50,
			resetsAt: RESETS_AT,
		};
		const { chat, tryConsume } = setup({
			quotaResult: refused,
			ownerIds: [9],
		});

		const result = await chat.reply({ userId: 9, text: "hi" });

		expect(result.kind).toBe("reply");
		expect(tryConsume).not.toHaveBeenCalled();
	});

	it("sends only the most recent messages, starting with a user message", async () => {
		const { chat, lastRequest } = setup({ historyMaxMessages: 4 });

		await chat.reply({ userId: 1, text: "q1" });
		await chat.reply({ userId: 1, text: "q2" });
		await chat.reply({ userId: 1, text: "q3" });

		expect(lastRequest().messages.map((m) => m.content)).toEqual([
			"q2",
			"answer",
			"q3",
		]);
	});

	it("sends everything when the history fits exactly in the cap", async () => {
		const { chat, lastRequest } = setup({ historyMaxMessages: 3 });

		await chat.reply({ userId: 1, text: "q1" });
		await chat.reply({ userId: 1, text: "q2" });

		expect(lastRequest().messages.map((m) => m.content)).toEqual([
			"q1",
			"answer",
			"q2",
		]);
	});

	it("still sends the new question when the cap is 1", async () => {
		const { chat, lastRequest } = setup({ historyMaxMessages: 1 });

		await chat.reply({ userId: 1, text: "q1" });
		await chat.reply({ userId: 1, text: "q2" });

		expect(lastRequest().messages).toEqual([{ role: "user", content: "q2" }]);
	});

	it("does not store anything when Claude fails, so a retry is clean", async () => {
		const { chat, complete, history, lastRequest } = setup();
		complete.mockRejectedValueOnce(new Error("overloaded"));

		await expect(chat.reply({ userId: 1, text: "hi" })).rejects.toThrowError(
			"overloaded",
		);
		await chat.reply({ userId: 1, text: "hi again" });

		expect(lastRequest().messages).toEqual([
			{ role: "user", content: "hi again" },
		]);
		expect(await history.load(1)).toHaveLength(2);
	});

	it("reports a refusal without storing the exchange", async () => {
		const { chat, history } = setup({
			reply: completion({ text: "", stopReason: "refusal" }),
		});

		const result = await chat.reply({ userId: 1, text: "hi" });

		expect(result).toEqual({ kind: "declined" });
		expect(await history.load(1)).toEqual([]);
	});

	it("reports a refusal as declined even when it carries text", async () => {
		const { chat } = setup({
			reply: completion({ text: "partial", stopReason: "refusal" }),
		});

		expect(await chat.reply({ userId: 1, text: "hi" })).toEqual({
			kind: "declined",
		});
	});

	it("reports an empty answer as declined", async () => {
		const { chat } = setup({ reply: completion({ text: "" }) });

		expect(await chat.reply({ userId: 1, text: "hi" })).toEqual({
			kind: "declined",
		});
	});

	it("forgets the conversation on clear", async () => {
		const { chat, lastRequest } = setup();
		await chat.reply({ userId: 1, text: "old" });

		await chat.clear(1);
		await chat.reply({ userId: 1, text: "new" });

		expect(lastRequest().messages).toEqual([{ role: "user", content: "new" }]);
	});

	describe("premium", () => {
		it("counts a premium user's request on the daily counter, not the weekly one", async () => {
			const { chat, tryConsume, premiumTryConsume, isActive } = setup({
				premiumActive: true,
			});

			const result = await chat.reply({ userId: 5, text: "hi" });

			expect(result.kind).toBe("reply");
			expect(isActive).toHaveBeenCalledExactlyOnceWith({
				userId: 5,
				now: NOW,
			});
			expect(premiumTryConsume).toHaveBeenCalledExactlyOnceWith({
				userId: 5,
				now: NOW,
			});
			expect(tryConsume).not.toHaveBeenCalled();
		});

		it("does not check premium for a free user's quota beyond one lookup", async () => {
			const { chat, premiumTryConsume } = setup();

			await chat.reply({ userId: 5, text: "hi" });

			expect(premiumTryConsume).not.toHaveBeenCalled();
		});

		it("stops a premium user over the daily limit and says it is the premium plan", async () => {
			const refused: QuotaResult = {
				allowed: false,
				used: 50,
				limit: 50,
				resetsAt: TOMORROW,
			};
			const { chat, complete } = setup({
				premiumActive: true,
				quotaResult: refused,
			});

			const result = await chat.reply({ userId: 1, text: "hi" });

			expect(result).toEqual({
				kind: "limit_reached",
				plan: "premium",
				used: 50,
				limit: 50,
				resetsAt: TOMORROW,
			});
			expect(complete).not.toHaveBeenCalled();
		});

		it("does not look up premium for owners or for over-long messages", async () => {
			const owner = setup({ ownerIds: [9] });
			const long = setup({ maxInputChars: 1 });

			await owner.chat.reply({ userId: 9, text: "hi" });
			await long.chat.reply({ userId: 1, text: "hi" });

			expect(owner.isActive).not.toHaveBeenCalled();
			expect(long.isActive).not.toHaveBeenCalled();
		});

		it("shows the daily counter in usage", async () => {
			const { chat, premiumUsage, usage } = setup({ premiumActive: true });

			const result = await chat.usage(1);

			expect(result).toEqual({
				kind: "quota",
				plan: "premium",
				used: 7,
				limit: 50,
				resetsAt: TOMORROW,
			});
			expect(premiumUsage).toHaveBeenCalledExactlyOnceWith({
				userId: 1,
				now: NOW,
			});
			expect(usage).not.toHaveBeenCalled();
		});
	});

	describe("usage", () => {
		it("shows a user their weekly requests without consuming one", async () => {
			const { chat, usage, tryConsume } = setup();

			const result = await chat.usage(1);

			expect(result).toEqual({
				kind: "quota",
				plan: "free",
				used: 4,
				limit: 50,
				resetsAt: RESETS_AT,
			});
			expect(usage).toHaveBeenCalledExactlyOnceWith({ userId: 1, now: NOW });
			expect(tryConsume).not.toHaveBeenCalled();
		});

		it("tells an owner they are unlimited without reading the quota", async () => {
			const { chat, usage } = setup({ ownerIds: [9] });

			expect(await chat.usage(9)).toEqual({ kind: "unlimited" });
			expect(usage).not.toHaveBeenCalled();
		});
	});

	describe("billing", () => {
		it("records the usage of a successful reply for the user", async () => {
			const { chat, record } = setup();

			await chat.reply({ userId: 5, text: "hi" });

			expect(record).toHaveBeenCalledExactlyOnceWith({
				userId: 5,
				usage: completion().usage,
			});
		});

		it("records the usage of a refused request, which Claude still processed", async () => {
			const { chat, record } = setup({
				reply: completion({ stopReason: "refusal", text: "" }),
			});

			await chat.reply({ userId: 5, text: "hi" });

			expect(record).toHaveBeenCalledOnce();
		});

		it("records nothing when the input is rejected before calling Claude", async () => {
			const { chat, record } = setup({ maxInputChars: 1 });

			await chat.reply({ userId: 5, text: "too long" });

			expect(record).not.toHaveBeenCalled();
		});

		it("records nothing and stores nothing when Claude fails", async () => {
			const { chat, record, complete, history } = setup();
			complete.mockRejectedValueOnce(new Error("upstream"));

			await expect(chat.reply({ userId: 5, text: "hi" })).rejects.toThrowError(
				"upstream",
			);

			expect(record).not.toHaveBeenCalled();
			expect(await history.load(5)).toEqual([]);
		});

		it("does not store the exchange or return the reply when billing fails", async () => {
			const { chat, history } = setup({ recordFails: true });

			await expect(chat.reply({ userId: 5, text: "hi" })).rejects.toThrowError(
				"ledger down",
			);

			expect(await history.load(5)).toEqual([]);
		});
	});
});
