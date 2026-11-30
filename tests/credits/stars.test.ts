import { describe, expect, it } from "vitest";
import { creditsPerStar, formatStars } from "../../src/credits/stars.js";

describe("creditsPerStar", () => {
	it("gives the buyer credits worth the Star's value divided by the margin", () => {
		expect(
			creditsPerStar({ starValueMicroUsd: 13_000, marginPercent: 200 }),
		).toBe(4_333);
	});

	it("gives the full Star value when there is no margin", () => {
		expect(
			creditsPerStar({ starValueMicroUsd: 13_000, marginPercent: 0 }),
		).toBe(13_000);
	});

	it("rounds down so the buyer never gets more than the margin allows", () => {
		expect(creditsPerStar({ starValueMicroUsd: 10, marginPercent: 200 })).toBe(
			3,
		);
	});

	it("is 0 when the margin leaves less than one credit per Star", () => {
		expect(creditsPerStar({ starValueMicroUsd: 1, marginPercent: 200 })).toBe(
			0,
		);
	});
});

describe("formatStars", () => {
	const rate = 4_333;

	it("shows zero as 0.00", () => {
		expect(formatStars({ credits: 0n, creditsPerStar: rate })).toBe("0.00");
	});

	it("shows whole Stars with two decimals", () => {
		expect(formatStars({ credits: 996_590n, creditsPerStar: rate })).toBe(
			"230.00",
		);
	});

	it("rounds down to hundredths so the user is never shown more than they have", () => {
		expect(formatStars({ credits: 4_333n + 43n, creditsPerStar: rate })).toBe(
			"1.00",
		);
		expect(formatStars({ credits: 4_333n + 44n, creditsPerStar: rate })).toBe(
			"1.01",
		);
	});

	it("pads the hundredths", () => {
		expect(
			formatStars({ credits: 5n * 4_333n + 50n, creditsPerStar: rate }),
		).toBe("5.01");
	});

	it("handles balances beyond the safe integer range exactly", () => {
		expect(
			formatStars({
				credits: 9_007_199_254_740_993n * 4_333n,
				creditsPerStar: rate,
			}),
		).toBe("9007199254740993.00");
	});
});
