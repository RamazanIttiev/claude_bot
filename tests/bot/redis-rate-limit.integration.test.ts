import { createClient } from "redis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRedisRateLimiter } from "../../src/bot/redis-rate-limit.js";

const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";
const PREFIX = "test:ratelimit:";

const client = createClient({ url: TEST_REDIS_URL });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
	await client.connect();
});

afterAll(async () => {
	client.destroy();
});

beforeEach(async () => {
	const keys = await client.keys(`${PREFIX}*`);
	if (keys.length > 0) await client.del(keys);
});

const limiter = (limit: number, windowMs = 60_000) =>
	createRedisRateLimiter({ client, limit, windowMs, prefix: PREFIX });

describe("redis rate limiter", () => {
	it("allows up to the limit within a window and then refuses", async () => {
		const subject = limiter(2);

		expect(await subject.tryConsume("a")).toBe(true);
		expect(await subject.tryConsume("a")).toBe(true);
		expect(await subject.tryConsume("a")).toBe(false);
	});

	it("counts each key separately", async () => {
		const subject = limiter(1);

		expect(await subject.tryConsume("a")).toBe(true);
		expect(await subject.tryConsume("b")).toBe(true);
		expect(await subject.tryConsume("a")).toBe(false);
	});

	it("shares the count between limiter instances, as separate processes would", async () => {
		expect(await limiter(1).tryConsume("a")).toBe(true);
		expect(await limiter(1).tryConsume("a")).toBe(false);
	});

	it("never lets more than the limit through under concurrency", async () => {
		const subject = limiter(5);

		const results = await Promise.all(
			Array.from({ length: 20 }, () => subject.tryConsume("a")),
		);

		expect(results.filter(Boolean)).toHaveLength(5);
	});

	it("starts a new window once the old one has expired", async () => {
		const subject = limiter(1, 100);

		expect(await subject.tryConsume("a")).toBe(true);
		expect(await subject.tryConsume("a")).toBe(false);
		await sleep(250);

		expect(await subject.tryConsume("a")).toBe(true);
	});

	it("does not extend the window on refused attempts", async () => {
		const subject = limiter(1, 300);

		expect(await subject.tryConsume("a")).toBe(true);
		await sleep(200);
		expect(await subject.tryConsume("a")).toBe(false);
		await sleep(200);

		expect(await subject.tryConsume("a")).toBe(true);
	});

	it("sets an expiry on the counter so keys do not accumulate", async () => {
		await limiter(1, 60_000).tryConsume("a");

		const ttl = await client.pTTL(`${PREFIX}a`);

		expect(ttl).toBeGreaterThan(0);
		expect(ttl).toBeLessThanOrEqual(60_000);
	});
});
