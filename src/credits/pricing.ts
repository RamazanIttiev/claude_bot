import type { Usage } from "../claude/claude-client.js";

export type Rates = {
	readonly inputPerMillion: number;
	readonly outputPerMillion: number;
	readonly cacheWritePerMillion: number;
	readonly cacheReadPerMillion: number;
};

const TOKENS_PER_UNIT = 1_000_000n;

export const priceUsage = ({
	usage,
	rates,
	marginPercent,
}: {
	readonly usage: Usage;
	readonly rates: Rates;
	readonly marginPercent: number;
}): bigint => {
	const upstream =
		BigInt(usage.inputTokens) * BigInt(rates.inputPerMillion) +
		BigInt(usage.outputTokens) * BigInt(rates.outputPerMillion) +
		BigInt(usage.cacheCreationInputTokens) *
			BigInt(rates.cacheWritePerMillion) +
		BigInt(usage.cacheReadInputTokens) * BigInt(rates.cacheReadPerMillion);
	const divisor = 100n * TOKENS_PER_UNIT;
	const withMargin = upstream * (100n + BigInt(marginPercent));
	return (withMargin + divisor - 1n) / divisor;
};
