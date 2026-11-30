export const TELEGRAM_TEXT_LIMIT = 4096;

const SEPARATORS = ["\n\n", "\n", " "] as const;

const isHighSurrogate = (unit: number): boolean =>
	unit >= 0xd800 && unit <= 0xdbff;

const findCut = (window: string, limit: number): number => {
	for (const separator of SEPARATORS) {
		const index = window.lastIndexOf(separator);
		if (index > 0) return index;
	}
	return isHighSurrogate(window.charCodeAt(limit - 1)) ? limit - 1 : limit;
};

const chunk = (text: string, limit: number): readonly string[] => {
	if (text.length <= limit) return [text];
	const cut = findCut(text.slice(0, limit + 1), limit);
	const separatorLength = text.startsWith("\n\n", cut)
		? 2
		: text.startsWith("\n", cut) || text.startsWith(" ", cut)
			? 1
			: 0;
	return [
		text.slice(0, cut),
		...chunk(text.slice(cut + separatorLength), limit),
	];
};

export const splitMessage = ({
	text,
	limit = TELEGRAM_TEXT_LIMIT,
}: {
	readonly text: string;
	readonly limit?: number;
}): readonly string[] =>
	chunk(text, limit)
		.map((piece) => piece.trimEnd())
		.filter((piece) => piece !== "");
