import { describe, expect, it } from "vitest";
import { isOwner, noBalances } from "../../src/bot/access.js";

describe("isOwner", () => {
	it("recognises configured owner ids only", () => {
		expect(isOwner({ ownerIds: [1, 2], userId: 2 })).toBe(true);
		expect(isOwner({ ownerIds: [1, 2], userId: 3 })).toBe(false);
	});
});

describe("noBalances", () => {
	it("reports no positive balance for anyone until credits exist", async () => {
		expect(await noBalances.hasPositiveBalance(1)).toBe(false);
	});
});
