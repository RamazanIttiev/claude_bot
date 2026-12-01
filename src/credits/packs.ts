export type Pack = { readonly stars: number; readonly credits: bigint };

const SIGNIFICANT_DIGITS = 2;

const roundToNiceNumber = (value: number): number => {
	const step = 10 ** Math.max(String(value).length - SIGNIFICANT_DIGITS, 0);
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
