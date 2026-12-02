import type { Usage } from "../claude/claude-client.js";

export type Rates = {
	readonly inputPerMillion: number;
	readonly outputPerMillion: number;
	readonly cacheWritePerMillion: number;
	readonly cacheReadPerMillion: number;
};

const TOKENS_PER_UNIT = 1_000_000n;

const CREDIT_RATES: ReadonlyMap<string, Rates> = new Map([
	[
		"claude-sonnet-5-5",
		{
			inputPerMillion: 20_000,
			outputPerMillion: 100_000,
			cacheWritePerMillion: 25_000,
			cacheReadPerMillion: 1_000,
		},
	],
	[
		"claude-haiku-5-5",
		{
			inputPerMillion: 1_000,
			outputPerMillion: 5_000,
			cacheWritePerMillion: 1_250,
			cacheReadPerMillion: 100,
		},
	],
]);

export const creditRatesFor = ({
	model,
}: {
	readonly model: string;
}): Rates | undefined => CREDIT_RATES.get(model);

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

export const holdFor = ({
	rates,
	inputChars,
	maxOutputTokens,
}: {
	readonly rates: Rates;
	readonly inputChars: number;
	readonly maxOutputTokens: number;
}): bigint => {
	const inputRate = Math.max(rates.inputPerMillion, rates.cacheWritePerMillion);
	const worstCase =
		BigInt(inputChars) * BigInt(inputRate) +
		BigInt(maxOutputTokens) * BigInt(rates.outputPerMillion);
	return (worstCase + TOKENS_PER_UNIT - 1n) / TOKENS_PER_UNIT;
};
