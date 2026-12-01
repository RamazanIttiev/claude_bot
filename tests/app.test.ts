import { Bot } from "grammy";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrap } from "../src/bootstrap.js";
import { testDatabaseUrl } from "./support/test-database.js";

const validEnv = {
	TELEGRAM_BOT_TOKEN: "123:abc",
	ANTHROPIC_API_KEY: "sk-test",
	DATABASE_URL: testDatabaseUrl(),
	REDIS_URL: "redis://localhost:6379",
	OWNER_TELEGRAM_IDS: "111",
	PORT: "0",
};

const stubEnv = (env: Record<string, string>) => {
	for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
};

const stdoutLines = (spy: {
	mock: { calls: readonly (readonly unknown[])[] };
}) =>
	spy.mock.calls
		.flatMap(([chunk]) => String(chunk).split("\n"))
		.filter(Boolean);

beforeEach(() => {
	vi.spyOn(Bot.prototype, "start").mockReturnValue(new Promise(() => {}));
	vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.resetModules();
});

describe("application", () => {
	it("serves liveness and readiness with a valid environment", async () => {
		stubEnv(validEnv);
		vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const app = await bootstrap();
		try {
			const server = app.getHttpServer();
			const live = await request(server).get("/health/live");
			const ready = await request(server).get("/health/ready");

			expect(live.status).toBe(200);
			expect(live.body.status).toBe("ok");
			expect(ready.status).toBe(200);
			expect(ready.body.status).toBe("ok");
		} finally {
			await app.close();
		}
	});

	it("refuses to start with an invalid environment", async () => {
		stubEnv({ ...validEnv, TELEGRAM_BOT_TOKEN: "" });
		vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await expect(bootstrap()).rejects.toThrowError(/TELEGRAM_BOT_TOKEN/);
	});

	it("logs one JSON object per line", async () => {
		stubEnv(validEnv);
		const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const app = await bootstrap();
		await app.close();

		const entries = stdoutLines(stdout).map((line) => JSON.parse(line));
		expect(entries.length).toBeGreaterThan(0);
		expect(entries.map((entry) => entry.message)).toContain(
			"Nest application successfully started",
		);
	});

	it("shuts down cleanly on SIGTERM", async () => {
		stubEnv(validEnv);
		const kill = vi.spyOn(process, "kill").mockReturnValue(true);
		vi.spyOn(process.stdout, "write").mockReturnValue(true);
		const app = await bootstrap();
		const server = app.getHttpServer();
		expect(server.listening).toBe(true);

		process.emit("SIGTERM", "SIGTERM");
		await vi.waitFor(() =>
			expect(kill).toHaveBeenCalledWith(process.pid, "SIGTERM"),
		);

		expect(server.listening).toBe(false);
	});
});

describe("main", () => {
	it("starts the application when imported", async () => {
		stubEnv(validEnv);
		const kill = vi.spyOn(process, "kill").mockReturnValue(true);
		const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);

		await import("../src/main.js");

		const messages = stdoutLines(stdout).map(
			(line) => JSON.parse(line).message,
		);
		expect(messages).toContain("Nest application successfully started");
		process.emit("SIGTERM", "SIGTERM");
		await vi.waitFor(() => expect(kill).toHaveBeenCalled());
	});

	it("logs the failure and exits with code 1 on an invalid environment", async () => {
		stubEnv({ ...validEnv, REDIS_URL: "" });
		const exit = vi
			.spyOn(process, "exit")
			.mockImplementation(() => undefined as never);
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await import("../src/main.js");

		expect(exit).toHaveBeenCalledWith(1);
		expect(stderr.mock.calls.join("")).toMatch(/REDIS_URL/);
	});

	it("logs a failure that is not an Error", async () => {
		vi.doMock("../src/bootstrap.js", () => ({
			bootstrap: () => Promise.reject("boom"),
		}));
		const exit = vi
			.spyOn(process, "exit")
			.mockImplementation(() => undefined as never);
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await import("../src/main.js");

		expect(exit).toHaveBeenCalledWith(1);
		expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toEqual({
			level: "fatal",
			message: "boom",
		});
		vi.doUnmock("../src/bootstrap.js");
	});
});
