import { describe, expect, it } from "vitest";
import type { Usage } from "../../src/claude/claude-client.js";
import {
	creditRatesFor,
	priceUsage,
	type Rates,
} from "../../src/credits/pricing.js";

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

describe("credit rates per model (1 credit = $0.0001 of upstream cost)", () => {
	const priceFor = (
		model: string,
		tokens: Partial<Usage>,
	): bigint | undefined => {
		const modelRates = creditRatesFor({ model });
		return (
			modelRates && priceUsage({ usage: usage(tokens), rates: modelRates })
		);
	};

	it.each([
		["input", { inputTokens: 1_000_000 }, 20_000n],
		["output", { outputTokens: 1_000_000 }, 100_000n],
		["cache write", { cacheCreationInputTokens: 1_000_000 }, 25_000n],
		["cache read", { cacheReadInputTokens: 1_000_000 }, 1_000n],
	])("charges Sonnet 5.5 %s tokens per million", (_kind, tokens, credits) => {
		expect(priceFor("claude-sonnet-5-5", tokens)).toBe(credits);
	});

	it.each([
		["input", { inputTokens: 1_000_000 }, 1_000n],
		["output", { outputTokens: 1_000_000 }, 5_000n],
		["cache write", { cacheCreationInputTokens: 1_000_000 }, 1_250n],
		["cache read", { cacheReadInputTokens: 1_000_000 }, 100n],
	])("charges Haiku 5.5 %s tokens per million", (_kind, tokens, credits) => {
		expect(priceFor("claude-haiku-5-5", tokens)).toBe(credits);
	});

	it("costs a typical Sonnet message (2,000 in, 500 out) 90 credits", () => {
		expect(
			priceFor("claude-sonnet-5-5", { inputTokens: 2_000, outputTokens: 500 }),
		).toBe(90n);
	});

	it("rounds a single Haiku cache-read token up to one credit", () => {
		expect(priceFor("claude-haiku-5-5", { cacheReadInputTokens: 1 })).toBe(1n);
	});

	it("has no rates for a model it does not know", () => {
		expect(creditRatesFor({ model: "claude-unknown" })).toBeUndefined();
	});
});
