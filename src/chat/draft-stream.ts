import { splitMessage } from "./split-message.js";

export type DraftStream = {
	push(textSoFar: string): void;
	settle(): Promise<void>;
};

export const createDraftStream = ({
	send,
	now,
	intervalMs,
}: {
	readonly send: (text: string) => Promise<unknown>;
	readonly now: () => number;
	readonly intervalMs: number;
}): DraftStream => {
	const state: {
		lastSentAt: number | undefined;
		lastText: string;
		inFlight: Promise<void> | undefined;
		settled: boolean;
	} = {
		lastSentAt: undefined,
		lastText: "",
		inFlight: undefined,
		settled: false,
	};
	return {
		push: (textSoFar) => {
			if (state.settled || state.inFlight) return;
			const shown = splitMessage({ text: textSoFar }).at(-1);
			if (shown === undefined || shown === state.lastText) return;
			const at = now();
			if (state.lastSentAt !== undefined && at - state.lastSentAt < intervalMs)
				return;
			state.lastSentAt = at;
			state.lastText = shown;
			state.inFlight = send(shown)
				.then(
					() => undefined,
					() => undefined,
				)
				.finally(() => {
					state.inFlight = undefined;
				});
		},
		settle: async () => {
			state.settled = true;
			await state.inFlight;
		},
	};
};
