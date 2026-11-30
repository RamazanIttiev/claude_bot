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

const setup = () => {
	const recordUsage = vi.fn<CreditLedger["recordUsage"]>(async () => ({
		charged: 0n,
	}));
	const ledger: Pick<CreditLedger, "recordUsage"> = { recordUsage };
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
