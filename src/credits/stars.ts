const PERCENT = 100n;
const CENTS = 100n;

export const creditsPerStar = ({
	starValueMicroUsd,
	marginPercent,
}: {
	readonly starValueMicroUsd: number;
	readonly marginPercent: number;
}): number =>
	Number(
		(BigInt(starValueMicroUsd) * PERCENT) / (PERCENT + BigInt(marginPercent)),
	);

export const formatStars = ({
	credits,
	creditsPerStar: rate,
}: {
	readonly credits: bigint;
	readonly creditsPerStar: number;
}): string => {
	const hundredths = (credits * CENTS) / BigInt(rate);
	const cents = (hundredths % CENTS).toString().padStart(2, "0");
	return `${hundredths / CENTS}.${cents}`;
};
