import type { RateLimiter } from "./rate-limit.js";

export type RedisClient = {
	multi(): {
		incr(key: string): {
			pExpire(
				key: string,
				milliseconds: number,
				mode: "NX",
			): { execTyped(): Promise<[number, number]> };
		};
	};
};

export const createRedisRateLimiter = ({
	client,
	limit,
	windowMs,
	prefix,
}: {
	readonly client: RedisClient;
	readonly limit: number;
	readonly windowMs: number;
	readonly prefix: string;
}): RateLimiter => ({
	tryConsume: async (key) => {
		const redisKey = `${prefix}${key}`;
		const [count] = await client
			.multi()
			.incr(redisKey)
			.pExpire(redisKey, windowMs, "NX")
			.execTyped();
		return count <= limit;
	},
});
