import { describe, expect, it } from "vitest";
import {
	splitMessage,
	TELEGRAM_TEXT_LIMIT,
} from "../../src/chat/split-message.js";

describe("splitMessage", () => {
	it("uses Telegram's 4096 character limit by default", () => {
		expect(TELEGRAM_TEXT_LIMIT).toBe(4096);
		expect(splitMessage({ text: "a".repeat(4096) })).toHaveLength(1);
		expect(splitMessage({ text: "a".repeat(4097) })).toHaveLength(2);
	});

	it("keeps short text in one piece", () => {
		expect(splitMessage({ text: "hello", limit: 10 })).toEqual(["hello"]);
		expect(splitMessage({ text: "0123456789", limit: 10 })).toEqual([
			"0123456789",
		]);
	});

	it("keeps text that is exactly at the limit whole, even with spaces", () => {
		expect(splitMessage({ text: "aaaa bbbb", limit: 9 })).toEqual([
			"aaaa bbbb",
		]);
	});

	it("prefers to cut at a blank line", () => {
		expect(splitMessage({ text: "aaa\n\nbbb\nccc", limit: 9 })).toEqual([
			"aaa",
			"bbb\nccc",
		]);
	});

	it("falls back to a line break, then a space", () => {
		expect(splitMessage({ text: "aaa bbb\nccc ddd", limit: 9 })).toEqual([
			"aaa bbb",
			"ccc ddd",
		]);
		expect(splitMessage({ text: "aaaa bbbb cccc", limit: 9 })).toEqual([
			"aaaa bbbb",
			"cccc",
		]);
	});

	it("cuts hard when there is no break point", () => {
		expect(splitMessage({ text: "abcdefghij", limit: 4 })).toEqual([
			"abcd",
			"efgh",
			"ij",
		]);
	});

	it("never cuts at the very start of the window", () => {
		expect(splitMessage({ text: "\nabcdefgh", limit: 4 })).toEqual([
			"\nabc",
			"defg",
			"h",
		]);
	});

	it("does not split a surrogate pair", () => {
		const pieces = splitMessage({ text: "ab😀cd", limit: 3 });
		expect(pieces).toEqual(["ab", "😀c", "d"]);
		expect(pieces.every((piece) => piece.length <= 3)).toBe(true);
	});

	it.each([
		["\ud800", ["ab", "\ud800cd"]],
		["\udbff", ["ab", "\udbffcd"]],
		["\udc00", ["ab\udc00", "cd"]],
	])(
		"treats only high surrogates (%j) as unsafe cut points",
		(unit, expected) => {
			expect(splitMessage({ text: `ab${unit}cd`, limit: 3 })).toEqual(expected);
		},
	);

	it("drops pieces that would be empty", () => {
		expect(splitMessage({ text: "abc\n\n\n\n   \n\ndef", limit: 5 })).toEqual([
			"abc",
			"def",
		]);
	});

	it("returns no pieces for blank text", () => {
		expect(splitMessage({ text: "  \n " })).toEqual([]);
	});
});
