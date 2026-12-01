import { describe, expect, it } from "vitest";
import { statusMessage } from "../../src/chat/status-message.js";

const NOW = new Date("2026-12-02T10:00:00Z");

const quotaUsage = ({
	balance = 0n,
	used = 18,
	limit = 30,
	resetsIn = "PT76H",
}: {
	readonly balance?: bigint;
	readonly used?: number;
	readonly limit?: number;
	readonly resetsIn?: "PT76H" | { readonly seconds: number };
} = {}) => ({
	kind: "quota" as const,
	balance,
	used,
	limit,
	resetsAt: new Date(
		NOW.getTime() +
			(resetsIn === "PT76H" ? 76 * 3_600_000 : resetsIn.seconds * 1000),
	),
});

const render = (
	overrides: Parameters<typeof quotaUsage>[0] = {},
	models: { readonly paid?: string; readonly free?: string } = {},
): string =>
	statusMessage({
		usage: quotaUsage(overrides),
		now: NOW,
		paidModel: models.paid ?? "claude-sonnet-5-5",
		freeModel: models.free ?? "claude-haiku-5-5",
	});

describe("statusMessage", () => {
	it("shows the Pay as you go plan with the balance and the paid model to a user with credits", () => {
		expect(render({ balance: 1_234n })).toBe(
			[
				"Plan: Pay as you go",
				"💰 Balance: 1,234 credits",
				"🤖 Model: Claude Sonnet 5.5",
				"",
				"Top up: /buy",
			].join("\n"),
		);
	});

	it("shows Pay as you go even for a single credit, whatever is left of the free allowance", () => {
		expect(render({ balance: 1n, used: 0 })).toMatch(
			/^Plan: Pay as you go\n💰 Balance: 1 credits\n/,
		);
	});

	it("shows the Free plan with what is left, when it resets, the free model and the paid one on offer when the balance is empty", () => {
		expect(render({ balance: 0n })).toBe(
			[
				"Plan: Free",
				"📊 Free requests left this week: 12 of 30",
				"Resets in 3d 4h",
				"💰 Balance: 0 credits",
				"🤖 Model: Claude Haiku 5.5",
				"",
				"Want Claude Sonnet 5.5? Top up: /buy",
			].join("\n"),
		);
	});

	it("says 30 of 30 before the first free request and 0 of 30 once they are used up", () => {
		expect(render({ used: 0 })).toContain("left this week: 30 of 30");
		expect(render({ used: 30 })).toContain("left this week: 0 of 30");
	});

	it("never shows a negative number of free requests left", () => {
		expect(render({ used: 31 })).toContain("left this week: 0 of 30");
	});

	it.each([
		[{ seconds: 86_400 }, "Resets in 1d"],
		[{ seconds: 3 * 86_400 + 4 * 3_600 + 59 * 60 }, "Resets in 3d 4h"],
		[{ seconds: 3_600 }, "Resets in 1h"],
		[{ seconds: 4 * 3_600 + 12 * 60 + 59 }, "Resets in 4h 12m"],
		[{ seconds: 12 * 60 }, "Resets in 12m"],
		[{ seconds: 60 }, "Resets in 1m"],
		[{ seconds: 59 }, "Resets in less than a minute"],
		[{ seconds: 0 }, "Resets in less than a minute"],
		[{ seconds: -5 }, "Resets in less than a minute"],
	])("writes the time until the reset for %j as %s", (resetsIn, expected) => {
		expect(render({ resetsIn }).split("\n")[2]).toBe(expected);
	});

	it("writes model names the Telegram HTML parser cannot misread", () => {
		const text = render({}, { free: "a<b>&c", paid: "<i>x</i>" });

		expect(text).toContain("🤖 Model: a&lt;b&gt;&amp;c");
		expect(text).toContain("Want &lt;i&gt;x&lt;/i&gt;? Top up: /buy");
	});

	it("falls back to the model id for a model without a display name", () => {
		expect(render({ balance: 5n }, { paid: "claude-future-9" })).toContain(
			"🤖 Model: claude-future-9",
		);
	});
});
