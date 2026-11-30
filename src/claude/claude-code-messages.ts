import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { ChatMessage, MessagesApi } from "./claude-client.js";

const cliResult = z.object({
	is_error: z.boolean(),
	result: z.string(),
	stop_reason: z.string().nullish(),
	usage: z.object({
		input_tokens: z.number(),
		output_tokens: z.number(),
		cache_creation_input_tokens: z.number().nullish(),
		cache_read_input_tokens: z.number().nullish(),
	}),
});

type CliResult = z.infer<typeof cliResult>;

const ROLE_LABEL = { user: "User", assistant: "Assistant" } as const;

const toTranscript = (messages: readonly ChatMessage[]): string =>
	messages
		.map((message) => `${ROLE_LABEL[message.role]}: ${message.content}`)
		.join("\n\n");

const run = ({
	command,
	args,
	input,
	token,
	timeoutMs,
}: {
	readonly command: string;
	readonly args: readonly string[];
	readonly input: string;
	readonly token: string;
	readonly timeoutMs: number;
}): Promise<string> =>
	new Promise((resolve, reject) => {
		const { ANTHROPIC_API_KEY: _omitted, ...inherited } = process.env;
		const child = execFile(
			command,
			[...args],
			{
				cwd: tmpdir(),
				env: { ...inherited, CLAUDE_CODE_OAUTH_TOKEN: token },
				timeout: timeoutMs,
				maxBuffer: 16 * 1024 * 1024,
			},
			(error, stdout, stderr) => {
				if (error === null) return resolve(stdout);
				if (error.killed)
					return reject(
						new Error(`Claude Code timed out after ${timeoutMs} ms`),
					);
				if (typeof error.code === "number")
					return reject(
						new Error(
							`Claude Code exited with ${error.code}: ${stderr.trim()}`,
						),
					);
				return reject(
					new Error(`Claude Code could not start: ${error.message}`),
				);
			},
		);
		child.stdin?.end(input);
	});

const parseResult = (stdout: string): CliResult => {
	try {
		return cliResult.parse(JSON.parse(stdout));
	} catch {
		throw new Error("Claude Code returned unreadable output");
	}
};

export const createClaudeCodeMessages = ({
	oauthToken,
	timeoutMs,
	command = "claude",
}: {
	readonly oauthToken: string;
	readonly timeoutMs: number;
	readonly command?: string;
}): MessagesApi => ({
	create: async ({ model, system, messages }) => {
		const stdout = await run({
			command,
			args: [
				"-p",
				"--output-format",
				"json",
				"--no-session-persistence",
				"--tools",
				"",
				"--model",
				model,
				"--system-prompt",
				system,
			],
			input: toTranscript(messages),
			token: oauthToken,
			timeoutMs,
		});
		const parsed = parseResult(stdout);
		if (parsed.is_error)
			throw new Error(`Claude Code failed: ${parsed.result}`);
		return {
			content: [{ type: "text", text: parsed.result }],
			stop_reason: parsed.stop_reason ?? null,
			usage: {
				input_tokens: parsed.usage.input_tokens,
				output_tokens: parsed.usage.output_tokens,
				cache_creation_input_tokens:
					parsed.usage.cache_creation_input_tokens ?? 0,
				cache_read_input_tokens: parsed.usage.cache_read_input_tokens ?? 0,
			},
		};
	},
});
