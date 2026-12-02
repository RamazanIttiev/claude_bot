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
	output_config: { effort: "low" as const },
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
	describe("streaming", () => {
		const eventLine = (event: Record<string, unknown>) =>
			JSON.stringify({ type: "stream_event", event });
		const deltaLine = (text: string) =>
			eventLine({
				type: "content_block_delta",
				index: 0,
				delta: { type: "text_delta", text },
			});
		const streamScript = (lines: readonly string[]) =>
			`cat >/dev/null\ncat <<'EOF'\n${lines.join("\n")}\nEOF`;
		const stream = (command: string, seen: string[] = []) =>
			createClaudeCodeMessages({
				oauthToken: "tok-1",
				timeoutMs: 5000,
				command,
			}).stream(params, (text) => seen.push(text));

		it("reports the text so far after every text delta and returns the result line as the response", async () => {
			const { command } = await fakeClaude(
				streamScript([
					JSON.stringify({ type: "system", subtype: "init" }),
					eventLine({ type: "message_start" }),
					deltaLine("Hel"),
					deltaLine("lo"),
					JSON.stringify({ type: "assistant" }),
					eventLine({ type: "message_stop" }),
					resultJson({ result: "Hello" }),
				]),
			);
			const seen: string[] = [];

			const response = await stream(command, seen);

			expect(seen).toEqual(["Hel", "Hello"]);
			expect(response).toEqual({
				content: [{ type: "text", text: "Hello" }],
				stop_reason: "end_turn",
				usage: {
					input_tokens: 3,
					output_tokens: 4,
					cache_creation_input_tokens: 5,
					cache_read_input_tokens: 6,
				},
			});
		});

		it("asks the CLI for partial messages as stream-json", async () => {
			const { dir, command } = await fakeClaude(
				`printf '%s\\n' "$@" >"$(dirname "$0")/args"\ncat >/dev/null\necho '${resultJson()}'`,
			);

			await stream(command);

			expect((await readFile(join(dir, "args"), "utf8")).split("\n")).toEqual([
				"-p",
				"--output-format",
				"stream-json",
				"--verbose",
				"--include-partial-messages",
				"--no-session-persistence",
				"--tools",
				"",
				"--model",
				"claude-sonnet-5-5",
				"--system-prompt",
				"SYS",
				"",
			]);
		});

		it("puts a line together when it arrives in pieces", async () => {
			const line = deltaLine("Hi");
			const { command } = await fakeClaude(
				`cat >/dev/null\nprintf '%s' '${line.slice(0, 20)}'\nsleep 0.2\nprintf '%s\\n' '${line.slice(20)}'\necho '${resultJson({ result: "Hi" })}'`,
			);
			const seen: string[] = [];

			await stream(command, seen);

			expect(seen).toEqual(["Hi"]);
		});

		it("waits for the newline before it counts a line, even when the line is already valid JSON", async () => {
			const { command } = await fakeClaude(
				`cat >/dev/null\nprintf '%s' '${deltaLine("Hi")}'\nsleep 0.2\nprintf '\\n'\necho '${resultJson({ result: "Hi" })}'`,
			);
			const seen: string[] = [];

			await stream(command, seen);

			expect(seen).toEqual(["Hi"]);
		});

		it("ignores deltas that are not text and lines that are not JSON", async () => {
			const { command } = await fakeClaude(
				streamScript([
					"not json at all",
					eventLine({
						type: "content_block_delta",
						index: 0,
						delta: { type: "thinking_delta", thinking: "hmm" },
					}),
					eventLine({
						type: "content_block_delta",
						index: 0,
						delta: { type: "text_delta" },
					}),
					deltaLine("ok"),
					resultJson({ result: "ok" }),
				]),
			);
			const seen: string[] = [];

			await stream(command, seen);

			expect(seen).toEqual(["ok"]);
		});

		it("throws the CLI's message when the result is an error", async () => {
			const { command } = await fakeClaude(
				streamScript([
					deltaLine("par"),
					resultJson({ is_error: true, result: "overloaded" }),
				]),
			);

			await expect(stream(command)).rejects.toThrowError(
				"Claude Code failed: overloaded",
			);
		});

		it("throws when there is no result line", async () => {
			const { command } = await fakeClaude(streamScript([deltaLine("par")]));

			await expect(stream(command)).rejects.toThrowError(
				/Claude Code returned unreadable output/,
			);
		});

		it("throws with stderr and exit code when the process fails", async () => {
			const { command } = await fakeClaude(
				"cat >/dev/null\necho boom >&2\nexit 3",
			);

			await expect(stream(command)).rejects.toThrowError(
				/^Claude Code exited with 3: boom$/,
			);
		});
	});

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
