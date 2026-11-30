import { describe, expect, it } from "vitest";
import type { Usage } from "../../src/claude/claude-client.js";
import { priceUsage, type Rates } from "../../src/credits/pricing.js";

const rates: Rates = {
	inputPerMillion: 2_000_000,
	outputPerMillion: 10_000_000,
	cacheWritePerMillion: 2_500_000,
	cacheReadPerMillion: 100_000,
};

const usage = (overrides: Partial<Usage> = {}): Usage => ({
	inputTokens: 0,
	outputTokens: 0,
	cacheCreationInputTokens: 0,
	cacheReadInputTokens: 0,
	...overrides,
});

describe("priceUsage", () => {
	it("prices input tokens at the input rate", () => {
		expect(
			priceUsage({
				usage: usage({ inputTokens: 1_000_000 }),
				rates,
			}),
		).toBe(2_000_000n);
	});

	it("prices output tokens at the output rate", () => {
		expect(
			priceUsage({
				usage: usage({ outputTokens: 1_000 }),
				rates,
			}),
		).toBe(10_000n);
	});

	it("never adds a margin: the cost is what the usage cost upstream", () => {
		expect(priceUsage({ usage: usage({ outputTokens: 1_000 }), rates })).toBe(
			10_000n,
		);
	});

	it("prices cache writes and cache reads at their own rates", () => {
		expect(
			priceUsage({
				usage: usage({
					cacheCreationInputTokens: 1_000_000,
					cacheReadInputTokens: 1_000_000,
				}),
				rates,
			}),
		).toBe(2_600_000n);
	});

	it("rounds up so any non-zero usage costs at least one credit", () => {
		expect(
			priceUsage({
				usage: usage({ cacheReadInputTokens: 1 }),
				rates: { ...rates, cacheReadPerMillion: 1 },
			}),
		).toBe(1n);
	});

	it("charges nothing for zero usage", () => {
		expect(priceUsage({ usage: usage(), rates })).toBe(0n);
	});

	it("computes large amounts with integer arithmetic", () => {
		expect(
			priceUsage({
				usage: usage({ inputTokens: 123_456_789 }),
				rates: { ...rates, inputPerMillion: 3_333_333 },
			}),
		).toBe(411_522_589n);
	});
});
