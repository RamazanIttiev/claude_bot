export type Pack = { readonly stars: number; readonly credits: bigint };

const SIGNIFICANT_DIGITS = 2;
const UNROUNDED_BELOW = 10 ** SIGNIFICANT_DIGITS;

const roundToNiceNumber = (value: number): number => {
	if (value < UNROUNDED_BELOW) return value;
	const step = 10 ** (String(value).length - SIGNIFICANT_DIGITS);
	return Math.floor((value + step / 2) / step) * step;
};

const starsFor = ({
	credits,
	creditsPerStar,
}: {
	readonly credits: number;
	readonly creditsPerStar: number;
}): number => roundToNiceNumber(Math.ceil(credits / creditsPerStar));

export const buildPacks = ({
	creditsPacks,
	creditsPerStar,
}: {
	readonly creditsPacks: readonly number[];
	readonly creditsPerStar: number;
}): readonly Pack[] =>
	creditsPacks.map((credits) => ({
		stars: starsFor({ credits, creditsPerStar }),
		credits: BigInt(credits),
	}));
