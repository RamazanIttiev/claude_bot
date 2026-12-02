const MODEL_NAMES: ReadonlyMap<string, string> = new Map([
	["claude-sonnet-5-5", "Claude Sonnet 5.5"],
	["claude-haiku-5-5", "Claude Haiku 5.5"],
]);

export const escapeHtml = (text: string): string =>
	text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const modelName = (model: string): string =>
	escapeHtml(MODEL_NAMES.get(model) ?? model);

export const messages = {
	status: {
		unlimited: "You have unlimited requests.",
		payAsYouGo: ({
			credits,
			model,
		}: {
			readonly credits: string;
			readonly model: string;
		}): string =>
			[
				"Plan: Pay as you go",
				`💰 Balance: ${escapeHtml(credits)} credits`,
				`🤖 Model: ${modelName(model)}`,
				"",
				"Top up: /buy",
			].join("\n"),
		free: ({
			left,
			total,
			resetsIn,
			credits,
			model,
			paidModel,
		}: {
			readonly left: number;
			readonly total: number;
			readonly resetsIn: string;
			readonly credits: string;
			readonly model: string;
			readonly paidModel: string;
		}): string =>
			[
				"Plan: Free",
				`📊 Free requests left this week: ${left} of ${total}`,
				`Resets in ${escapeHtml(resetsIn)}`,
				`💰 Balance: ${escapeHtml(credits)} credits`,
				`🤖 Model: ${modelName(model)}`,
				"",
				`Want ${modelName(paidModel)}? Top up: /buy`,
			].join("\n"),
	},
	time: {
		days: (count: number): string => `${count}d`,
		hours: (count: number): string => `${count}h`,
		minutes: (count: number): string => `${count}m`,
		lessThanAMinute: "less than a minute",
	},
} as const;
