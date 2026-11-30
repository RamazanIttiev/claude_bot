import type { ValueTransformer } from "typeorm";

export const bigintCredits: ValueTransformer = {
	to: (value: bigint): string => value.toString(),
	from: (value: string): bigint => BigInt(value),
};

export const telegramId: ValueTransformer = {
	to: (value: number): number => value,
	from: (value: string): number => Number(value),
};
