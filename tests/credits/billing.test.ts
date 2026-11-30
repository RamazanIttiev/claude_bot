import { describe, expect, it, vi } from "vitest";
import type { Usage } from "../../src/claude/claude-client.js";
import { createBilling } from "../../src/credits/billing.js";
import type { CreditLedger } from "../../src/credits/ledger.js";

const usage: Usage = {
	inputTokens: 1_000,
	outputTokens: 500,
	cacheCreationInputTokens: 0,
	cacheReadInputTokens: 0,
};

const setup = ({ balance = 0n }: { balance?: bigint } = {}) => {
	const recordUsage = vi.fn<CreditLedger["recordUsage"]>(async () => ({
		charged: 0n,
	}));
	const ledger: Pick<CreditLedger, "balanceOf" | "recordUsage"> = {
		balanceOf: async () => balance,
		recordUsage,
	};
	const billing = createBilling({
		ledger,
		model: "the-model",
		rates: {
			inputPerMillion: 2_000_000,
			outputPerMillion: 10_000_000,
			cacheWritePerMillion: 0,
			cacheReadPerMillion: 0,
		},
		marginPercent: 50,
		ownerIds: [7],
	});
	return { billing, recordUsage };
};

describe("billing", () => {
	it("says a user with credits has a positive balance", async () => {
		const { billing } = setup({ balance: 1n });

		expect(await billing.hasPositiveBalance(1)).toBe(true);
	});

	it("says a user with a zero balance does not", async () => {
		const { billing } = setup({ balance: 0n });

		expect(await billing.hasPositiveBalance(1)).toBe(false);
	});

	it("records usage priced with the margin as billable for a normal user", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 1, usage });

		expect(recordUsage).toHaveBeenCalledWith({
			userId: 1,
			model: "the-model",
			usage,
			cost: 10_500n,
			billable: true,
		});
	});

	it("records usage for an owner without charging", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 7, usage });

		expect(recordUsage).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, billable: false }),
		);
	});
});
