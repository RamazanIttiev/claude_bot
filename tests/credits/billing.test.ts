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
		ownerIds: [7],
	});
	return { billing, recordUsage };
};

describe("billing", () => {
	it("records a paid request at the paid model's real cost, with no margin, as billable", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 1, usage, tier: "paid" });

		expect(recordUsage).toHaveBeenCalledWith({
			userId: 1,
			model: "paid-model",
			usage,
			cost: 7_000n,
			billable: true,
			tier: "paid",
		});
	});

	it("records a free request with the free model's real cost and never billable", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 1, usage, tier: "free" });

		expect(recordUsage).toHaveBeenCalledWith({
			userId: 1,
			model: "free-model",
			usage,
			cost: 350n,
			billable: false,
			tier: "free",
		});
	});

	it("logs an owner's free-tier request as owner too, never billable", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 7, usage, tier: "free" });

		expect(recordUsage).toHaveBeenCalledWith(
			expect.objectContaining({
				model: "free-model",
				billable: false,
				tier: "owner",
			}),
		);
	});

	it("records usage for an owner without charging", async () => {
		const { billing, recordUsage } = setup();

		await billing.record({ userId: 7, usage, tier: "paid" });

		expect(recordUsage).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, billable: false, tier: "owner" }),
		);
	});
});
