import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMessages } from "../../src/claude/create-messages.js";

const params = {
	model: "claude-sonnet-5-5",
	max_tokens: 10,
	system: "SYS",
	output_config: { effort: "low" as const },
	messages: [{ role: "user" as const, content: "ping" }],
};

const request = { timeoutMs: 5000, maxRetries: 0 };

afterEach(() => {
	vi.unstubAllEnvs();
});

const withFakeApi = async (
	run: (baseURL: string, seen: (string | undefined)[]) => Promise<void>,
) => {
	const seen: (string | undefined)[] = [];
	const server = createServer((req, res) => {
		seen.push(req.headers.authorization);
		res.setHeader("content-type", "application/json");
		res.end(
			JSON.stringify({
				id: "m",
				type: "message",
				role: "assistant",
				model: "claude-sonnet-5-5",
				content: [{ type: "text", text: "api" }],
				stop_reason: "end_turn",
				stop_sequence: null,
				usage: { input_tokens: 1, output_tokens: 1 },
			}),
		);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (address === null || typeof address === "string")
		throw new Error("no port");
	try {
		await run(`http://127.0.0.1:${address.port}`, seen);
	} finally {
		server.close();
	}
};

const fakeClaudeDir = async (text: string) => {
	const dir = await mkdtemp(join(tmpdir(), "fake-claude-"));
	const command = join(dir, "claude");
	await writeFile(
		command,
		`#!/bin/sh\ncat >/dev/null\necho '{"is_error":false,"result":"${text}","usage":{"input_tokens":1,"output_tokens":1}}'\n`,
	);
	await chmod(command, 0o755);
	return { dir, command };
};

describe("createMessages", () => {
	it("calls the Anthropic API with an API key", async () => {
		await withFakeApi(async (baseURL, seen) => {
			const response = await createMessages({
				auth: { kind: "api-key", apiKey: "sk-1" },
				baseURL,
				...request,
			}).create(params);

			expect(response.content).toEqual([{ type: "text", text: "api" }]);
			expect(seen).toEqual(["Bearer sk-1"]);
		});
	});

	it("reads the base URL from ANTHROPIC_BASE_URL when none is given", async () => {
		await withFakeApi(async (baseURL, seen) => {
			vi.stubEnv("ANTHROPIC_BASE_URL", baseURL);

			await createMessages({
				auth: { kind: "api-key", apiKey: "sk-2" },
				...request,
			}).create(params);

			expect(seen).toEqual(["Bearer sk-2"]);
		});
	});

	it("calls Claude Code with a subscription token", async () => {
		const { command } = await fakeClaudeDir("cli");

		const response = await createMessages({
			auth: { kind: "subscription-token", token: "tok" },
			command,
			...request,
		}).create(params);

		expect(response.content).toEqual([{ type: "text", text: "cli" }]);
		expect(response.usage.cache_read_input_tokens).toBe(0);
	});

	it("runs claude from PATH when no command is given", async () => {
		const { dir } = await fakeClaudeDir("path");
		vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);

		const response = await createMessages({
			auth: { kind: "subscription-token", token: "tok" },
			...request,
		}).create(params);

		expect(response.content).toEqual([{ type: "text", text: "path" }]);
	});
});
