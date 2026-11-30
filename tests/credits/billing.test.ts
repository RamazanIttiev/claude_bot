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

const PAID_RATES = {
	inputPerMillion: 2_000_000,
	outputPerMillion: 10_000_000,
	cacheWritePerMillion: 0,
	cacheReadPerMillion: 0,
};
const FREE_RATES = {
	inputPerMillion: 100_000,
	outputPerMillion: 500_000,
	cacheWritePerMillion: 0,
	cacheReadPerMillion: 0,
};

const setup = () => {
	const recordUsage = vi.fn<CreditLedger["recordUsage"]>(async () => ({
		charged: 0n,
	}));
	const ledger: Pick<CreditLedger, "recordUsage"> = { recordUsage };
	const billing = createBilling({
		ledger,
		models: {
			paid: { model: "paid-model", rates: PAID_RATES },
			free: { model: "free-model", rates: FREE_RATES },
		},
		marginPercent: 50,
		ownerIds: [7],
	});
	return { billing, recordUsage };
};

describe("billing", () => {
	it("records a paid request with the paid model's price and the margin, as billable", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 1, usage, tier: "paid" });

		expect(recordUsage).toHaveBeenCalledWith({
			userId: 1,
			model: "paid-model",
			usage,
			cost: 10_500n,
			billable: true,
		});
	});

	it("records a free request with the free model's upstream price, without margin and never billable", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 1, usage, tier: "free" });

		expect(recordUsage).toHaveBeenCalledWith({
			userId: 1,
			model: "free-model",
			usage,
			cost: 350n,
			billable: false,
		});
	});

	it("records usage for an owner without charging", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 7, usage, tier: "paid" });

		expect(recordUsage).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, billable: false }),
		);
	});
});
