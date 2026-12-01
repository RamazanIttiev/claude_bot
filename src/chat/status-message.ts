import { formatCredits } from "../credits/format-credits.js";
import { messages } from "../messages/catalog.js";
import type { UsageResult } from "./chat-service.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const joinUnits = (units: readonly string[]): string =>
	units.filter((unit) => unit !== "").join(" ");

const timeLeft = (milliseconds: number): string => {
	if (milliseconds < MINUTE) return messages.time.lessThanAMinute;
	const days = Math.floor(milliseconds / DAY);
	const hours = Math.floor((milliseconds % DAY) / HOUR);
	const minutes = Math.floor((milliseconds % HOUR) / MINUTE);
	if (days > 0)
		return joinUnits([
			messages.time.days(days),
			hours > 0 ? messages.time.hours(hours) : "",
		]);
	if (hours > 0)
		return joinUnits([
			messages.time.hours(hours),
			minutes > 0 ? messages.time.minutes(minutes) : "",
		]);
	return messages.time.minutes(minutes);
};

export const statusMessage = ({
	usage,
	now,
	paidModel,
	freeModel,
}: {
	readonly usage: Extract<UsageResult, { kind: "quota" }>;
	readonly now: Date;
	readonly paidModel: string;
	readonly freeModel: string;
}): string =>
	usage.balance > 0n
		? messages.status.payAsYouGo({
				credits: formatCredits(usage.balance),
				model: paidModel,
			})
		: messages.status.free({
				left: Math.max(usage.limit - usage.used, 0),
				total: usage.limit,
				resetsIn: timeLeft(usage.resetsAt.getTime() - now.getTime()),
				credits: formatCredits(usage.balance),
				model: freeModel,
				paidModel,
			});
