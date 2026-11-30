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
}: {
	readonly usage: Usage;
	readonly rates: Rates;
}): bigint => {
	const upstream =
		BigInt(usage.inputTokens) * BigInt(rates.inputPerMillion) +
		BigInt(usage.outputTokens) * BigInt(rates.outputPerMillion) +
		BigInt(usage.cacheCreationInputTokens) *
			BigInt(rates.cacheWritePerMillion) +
		BigInt(usage.cacheReadInputTokens) * BigInt(rates.cacheReadPerMillion);
	return (upstream + TOKENS_PER_UNIT - 1n) / TOKENS_PER_UNIT;
};
