import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaudeCodeMessages } from "../../src/claude/claude-code-messages.js";

const fakeClaude = async (script: string) => {
	const dir = await mkdtemp(join(tmpdir(), "fake-claude-"));
	const command = join(dir, "claude");
	await writeFile(command, `#!/bin/sh\n${script}\n`);
	await chmod(command, 0o755);
	return { dir, command };
};

const resultJson = (overrides: Record<string, unknown> = {}) =>
	JSON.stringify({
		type: "result",
		is_error: false,
		result: "pong",
		stop_reason: "end_turn",
		usage: {
			input_tokens: 3,
			output_tokens: 4,
			cache_creation_input_tokens: 5,
			cache_read_input_tokens: 6,
		},
		...overrides,
	});

const params = {
	model: "claude-sonnet-5-5",
	max_tokens: 10,
	system: "SYS",
	messages: [
		{ role: "user" as const, content: "ping" },
		{ role: "assistant" as const, content: "pong" },
		{ role: "user" as const, content: "again" },
	],
};

const create = (
	command: string,
	overrides: { oauthToken?: string; timeoutMs?: number } = {},
) =>
	createClaudeCodeMessages({
		oauthToken: "tok-1",
		timeoutMs: 5000,
		command,
		...overrides,
	}).create(params);

describe("createClaudeCodeMessages", () => {
	it("maps the headless JSON result to a messages response", async () => {
		const { command } = await fakeClaude(
			`cat >/dev/null\necho '${resultJson()}'`,
		);

		expect(await create(command)).toEqual({
			content: [{ type: "text", text: "pong" }],
			stop_reason: "end_turn",
			usage: {
				input_tokens: 3,
				output_tokens: 4,
				cache_creation_input_tokens: 5,
				cache_read_input_tokens: 6,
			},
		});
	});

	it("reports a null stop reason when the result has none", async () => {
		const { command } = await fakeClaude(
			`cat >/dev/null\necho '${resultJson({ stop_reason: undefined })}'`,
		);

		expect((await create(command)).stop_reason).toBeNull();
	});

	it("sends the model, system prompt and no tools, and the history on stdin", async () => {
		const { dir, command } = await fakeClaude(
			`printf '%s\\n' "$@" >"$(dirname "$0")/args"\ncat >"$(dirname "$0")/stdin"\necho '${resultJson()}'`,
		);

		await create(command);

		expect((await readFile(join(dir, "args"), "utf8")).split("\n")).toEqual([
			"-p",
			"--output-format",
			"json",
			"--no-session-persistence",
			"--tools",
			"",
			"--model",
			"claude-sonnet-5-5",
			"--system-prompt",
			"SYS",
			"",
		]);
		expect(await readFile(join(dir, "stdin"), "utf8")).toBe(
			"User: ping\n\nAssistant: pong\n\nUser: again",
		);
	});

	it("authenticates with the subscription token and never with an API key", async () => {
		const { dir, command } = await fakeClaude(
			`printf '%s|%s' "$CLAUDE_CODE_OAUTH_TOKEN" "$ANTHROPIC_API_KEY" >"$(dirname "$0")/env"\ncat >/dev/null\necho '${resultJson()}'`,
		);
		process.env.ANTHROPIC_API_KEY = "sk-must-not-leak";

		try {
			await create(command);
		} finally {
			delete process.env.ANTHROPIC_API_KEY;
		}

		expect(await readFile(join(dir, "env"), "utf8")).toBe("tok-1|");
	});

	it("runs outside the project so its CLAUDE.md is not loaded", async () => {
		const { dir, command } = await fakeClaude(
			`pwd -P >"$(dirname "$0")/cwd"\ncat >/dev/null\necho '${resultJson()}'`,
		);

		await create(command);

		const cwd = (await readFile(join(dir, "cwd"), "utf8")).trim();
		expect(cwd).not.toBe(process.cwd());
		expect(cwd.startsWith("/")).toBe(true);
	});

	it("throws the CLI's message when the result is an error", async () => {
		const { command } = await fakeClaude(
			`cat >/dev/null\necho '${resultJson({ is_error: true, result: "Failed to authenticate" })}'`,
		);

		await expect(create(command)).rejects.toThrowError(
			"Claude Code failed: Failed to authenticate",
		);
	});

	it("throws with stderr and exit code when the process fails", async () => {
		const { command } = await fakeClaude(
			"cat >/dev/null\necho boom >&2\nexit 3",
		);

		await expect(create(command)).rejects.toThrowError(
			/^Claude Code exited with 3: boom$/,
		);
	});

	it("throws when the output is not JSON", async () => {
		const { command } = await fakeClaude("cat >/dev/null\necho nope");

		await expect(create(command)).rejects.toThrowError(
			/Claude Code returned unreadable output/,
		);
	});

	it("throws when the command cannot be started", async () => {
		await expect(create("/nonexistent/claude")).rejects.toThrowError(
			/Claude Code could not start/,
		);
	});

	it("kills the process after the timeout", async () => {
		const { command } = await fakeClaude("cat >/dev/null\nsleep 5");

		await expect(create(command, { timeoutMs: 100 })).rejects.toThrowError(
			/Claude Code timed out after 100 ms/,
		);
	});
});
