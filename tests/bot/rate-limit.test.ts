import { describe, expect, it } from "vitest";
import { createInMemoryRateLimiter } from "../../src/bot/rate-limit.js";

const createClock = (start = 0) => {
	let now = start;
	return {
		now: () => now,
		advance: (ms: number) => {
			now += ms;
		},
	};
};

describe("in-memory rate limiter", () => {
	it("allows up to the limit within a window and then refuses", async () => {
		const clock = createClock();
		const limiter = createInMemoryRateLimiter({
			limit: 2,
			windowMs: 1000,
			now: clock.now,
		});

		expect(await limiter.tryConsume("a")).toBe(true);
		expect(await limiter.tryConsume("a")).toBe(true);
		expect(await limiter.tryConsume("a")).toBe(false);
	});

	it("counts each key separately", async () => {
		const limiter = createInMemoryRateLimiter({
			limit: 1,
			windowMs: 1000,
			now: createClock().now,
		});

		expect(await limiter.tryConsume("a")).toBe(true);
		expect(await limiter.tryConsume("b")).toBe(true);
		expect(await limiter.tryConsume("a")).toBe(false);
	});

	it("still refuses just before the window ends", async () => {
		const clock = createClock();
		const limiter = createInMemoryRateLimiter({
			limit: 1,
			windowMs: 1000,
			now: clock.now,
		});
		await limiter.tryConsume("a");

		clock.advance(999);

		expect(await limiter.tryConsume("a")).toBe(false);
	});

	it("allows again once the window has passed", async () => {
		const clock = createClock();
		const limiter = createInMemoryRateLimiter({
			limit: 1,
			windowMs: 1000,
			now: clock.now,
		});
		await limiter.tryConsume("a");

		clock.advance(1000);

		expect(await limiter.tryConsume("a")).toBe(true);
		expect(await limiter.tryConsume("a")).toBe(false);
	});
});
