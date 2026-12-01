import { describe, expect, it } from "vitest";
import { buildPacks } from "../../src/credits/packs.js";

const starsFor = (
	credits: number,
	creditsPerStar: number,
): number | undefined =>
	buildPacks({ creditsPacks: [credits], creditsPerStar })[0]?.stars;

describe("buildPacks", () => {
	it("keeps the credits of each pack exactly as configured, in order", () => {
		expect(
			buildPacks({ creditsPacks: [10_000, 5_000], creditsPerStar: 43 }).map(
				(pack) => pack.credits,
			),
		).toEqual([10_000n, 5_000n]);
	});

	it("prices a pack by dividing credits by credits per Star, rounded up and then to a nice number", () => {
		expect(starsFor(5_000, 43)).toBe(120);
		expect(starsFor(10_000, 43)).toBe(230);
	});

	it("never rounds a price below 100 Stars", () => {
		expect(starsFor(4_257, 43)).toBe(99);
		expect(starsFor(130, 43)).toBe(4);
	});

	it("keeps one-digit prices exact", () => {
		expect(starsFor(129, 43)).toBe(3);
		expect(starsFor(387, 43)).toBe(9);
	});

	it("charges exactly the division when it is already a whole nice number", () => {
		expect(starsFor(4_300, 43)).toBe(100);
	});

	it("rounds half up to two significant digits", () => {
		expect(starsFor(125, 1)).toBe(130);
		expect(starsFor(124, 1)).toBe(120);
		expect(starsFor(995, 1)).toBe(1_000);
		expect(starsFor(994, 1)).toBe(990);
		expect(starsFor(1_234_567, 1)).toBe(1_200_000);
	});

	it("charges at least one Star for any pack", () => {
		expect(starsFor(1, 43)).toBe(1);
	});
});
