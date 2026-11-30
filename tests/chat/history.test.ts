import { describe, expect, it } from "vitest";
import { createInMemoryHistory } from "../../src/chat/history.js";

describe("in-memory history", () => {
	it("is empty for an unknown user", async () => {
		expect(await createInMemoryHistory().load(1)).toEqual([]);
	});

	it("returns appended messages in order", async () => {
		const history = createInMemoryHistory();
		await history.append(1, [{ role: "user", content: "a" }]);
		await history.append(1, [
			{ role: "assistant", content: "b" },
			{ role: "user", content: "c" },
		]);

		expect((await history.load(1)).map((m) => m.content)).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	it("keeps users apart", async () => {
		const history = createInMemoryHistory();
		await history.append(1, [{ role: "user", content: "a" }]);

		expect(await history.load(2)).toEqual([]);
	});

	it("clears only the given user", async () => {
		const history = createInMemoryHistory();
		await history.append(1, [{ role: "user", content: "a" }]);
		await history.append(2, [{ role: "user", content: "b" }]);

		await history.clear(1);

		expect(await history.load(1)).toEqual([]);
		expect(await history.load(2)).toHaveLength(1);
	});
});
