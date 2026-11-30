export type RateLimiter = {
	tryConsume(key: string): Promise<boolean>;
};

type Window = { readonly startedAt: number; readonly count: number };

export const createInMemoryRateLimiter = ({
	limit,
	windowMs,
	now,
}: {
	readonly limit: number;
	readonly windowMs: number;
	readonly now: () => number;
}): RateLimiter => {
	const windows = new Map<string, Window>();
	return {
		tryConsume: async (key) => {
			const current = now();
			const existing = windows.get(key);
			const window =
				existing && current - existing.startedAt < windowMs
					? existing
					: { startedAt: current, count: 0 };
			if (window.count >= limit) return false;
			windows.set(key, { ...window, count: window.count + 1 });
			return true;
		},
	};
};
