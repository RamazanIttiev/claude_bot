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

const setup = ({
	paidRates = PAID_RATES,
	reserved = 0n,
}: {
	readonly paidRates?: typeof PAID_RATES;
	readonly reserved?: bigint;
} = {}) => {
	const recordUsage = vi.fn<CreditLedger["recordUsage"]>(async () => ({
		charged: 0n,
	}));
	const reserve = vi.fn<CreditLedger["reserve"]>(async () => reserved);
	const settle = vi.fn<CreditLedger["settle"]>(async () => ({ charged: 0n }));
	const release = vi.fn<CreditLedger["release"]>(async () => {});
	const ledger: Pick<
		CreditLedger,
		"recordUsage" | "reserve" | "settle" | "release"
	> = { recordUsage, reserve, settle, release };
	const billing = createBilling({
		ledger,
		maxOutputTokens: 1_000,
		models: {
			paid: { model: "paid-model", rates: paidRates },
			free: { model: "free-model", rates: FREE_RATES },
		},
		ownerIds: [7],
	});
	return { billing, recordUsage, reserve, settle, release };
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

describe("reserving credits before a paid request", () => {
	it("holds the worst-case cost: every input character as a token plus the full output allowance", async () => {
		const { billing, reserve } = setup({ reserved: 9_000n });

		const held = await billing.reserve({ userId: 1, inputChars: 500 });

		expect(held).toBe(9_000n);
		expect(reserve).toHaveBeenCalledExactlyOnceWith({
			userId: 1,
			maxCost: 11_000n,
		});
	});

	it("prices the input at the dearer of the input and cache-write rates", async () => {
		const { billing, reserve } = setup({
			paidRates: { ...PAID_RATES, cacheWritePerMillion: 3_000_000 },
		});

		await billing.reserve({ userId: 1, inputChars: 500 });

		expect(reserve).toHaveBeenCalledExactlyOnceWith({
			userId: 1,
			maxCost: 11_500n,
		});
	});

	it("rounds the hold up so it never undershoots", async () => {
		const { billing, reserve } = setup({
			paidRates: {
				inputPerMillion: 1,
				outputPerMillion: 0,
				cacheWritePerMillion: 0,
				cacheReadPerMillion: 0,
			},
		});

		await billing.reserve({ userId: 1, inputChars: 1 });

		expect(reserve).toHaveBeenCalledExactlyOnceWith({
			userId: 1,
			maxCost: 1n,
		});
	});
});

describe("settling a reserved request", () => {
	it("charges the paid model's real cost against what was held", async () => {
		const { billing, settle } = setup();

		await billing.settle({ userId: 1, usage, reserved: 9_000n });

		expect(settle).toHaveBeenCalledExactlyOnceWith({
			userId: 1,
			reserved: 9_000n,
			model: "paid-model",
			usage,
			cost: 7_000n,
		});
	});
});

describe("releasing a reservation", () => {
	it("hands the held credits back", async () => {
		const { billing, release } = setup();

		await billing.release({ userId: 1, reserved: 9_000n });

		expect(release).toHaveBeenCalledExactlyOnceWith({
			userId: 1,
			reserved: 9_000n,
		});
	});
});
