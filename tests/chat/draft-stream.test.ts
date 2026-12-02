import { describe, expect, it, vi } from "vitest";
import { createDraftStream } from "../../src/chat/draft-stream.js";

const setup = () => {
	const state = { now: 0 };
	const resolvers: (() => void)[] = [];
	const send = vi.fn(
		(_text: string) =>
			new Promise<void>((resolve) => {
				resolvers.push(resolve);
			}),
	);
	const stream = createDraftStream({
		send,
		now: () => state.now,
		intervalMs: 1000,
	});
	const finishSend = () => resolvers.shift()?.();
	const sentTexts = () => send.mock.calls.map(([text]) => text);
	return { state, send, stream, finishSend, sentTexts };
};

const settled = async (flush: () => void) => {
	flush();
	await Promise.resolve();
	await Promise.resolve();
};

describe("draft stream", () => {
	it("shows the first text straight away", () => {
		const { stream, sentTexts } = setup();

		stream.push("Hel");

		expect(sentTexts()).toEqual(["Hel"]);
	});

	it("does not send again until the interval has passed", async () => {
		const { state, stream, finishSend, sentTexts } = setup();
		stream.push("Hel");
		await settled(finishSend);

		state.now = 999;
		stream.push("Hello");

		expect(sentTexts()).toEqual(["Hel"]);
	});

	it("sends the latest text, skipping the ones in between, once the interval has passed", async () => {
		const { state, stream, finishSend, sentTexts } = setup();
		stream.push("Hel");
		await settled(finishSend);
		state.now = 500;
		stream.push("Hello");

		state.now = 1000;
		stream.push("Hello wor");

		expect(sentTexts()).toEqual(["Hel", "Hello wor"]);
	});

	it("waits for the previous send to finish even when the interval has passed", async () => {
		const { state, stream, finishSend, sentTexts } = setup();
		stream.push("Hel");

		state.now = 5000;
		stream.push("Hello");
		expect(sentTexts()).toEqual(["Hel"]);

		await settled(finishSend);
		stream.push("Hello again");
		expect(sentTexts()).toEqual(["Hel", "Hello again"]);
	});

	it("does not send the same text twice", async () => {
		const { state, stream, finishSend, sentTexts } = setup();
		stream.push("Hel");
		await settled(finishSend);

		state.now = 2000;
		stream.push("Hel");

		expect(sentTexts()).toEqual(["Hel"]);
	});

	it("ignores text that is only whitespace", () => {
		const { stream, send } = setup();

		stream.push(" \n ");
		stream.push("");

		expect(send).not.toHaveBeenCalled();
	});

	it("shows only the newest part of a text longer than one Telegram message", () => {
		const { stream, sentTexts } = setup();

		stream.push(`${"a".repeat(4000)}\n\n${"b".repeat(100)}`);

		expect(sentTexts()).toEqual(["b".repeat(100)]);
	});

	it("keeps going after a send fails", async () => {
		const { state, stream, send, sentTexts } = setup();
		send.mockImplementationOnce(async () => {
			throw new Error("draft refused");
		});
		stream.push("Hel");
		await settled(() => undefined);

		state.now = 1000;
		stream.push("Hello");

		expect(sentTexts()).toEqual(["Hel", "Hello"]);
	});

	it("settling waits for the send in flight, so no draft appears after the final message", async () => {
		const { stream, finishSend } = setup();
		stream.push("Hel");
		let done = false;

		const settling = stream.settle().then(() => {
			done = true;
		});
		await Promise.resolve();
		expect(done).toBe(false);

		finishSend();
		await settling;
		expect(done).toBe(true);
	});

	it("sends nothing after it has settled", async () => {
		const { state, stream, sentTexts } = setup();
		await stream.settle();

		state.now = 5000;
		stream.push("late");

		expect(sentTexts()).toEqual([]);
	});
});
