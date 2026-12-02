import { createServer, type IncomingMessage, type Server } from "node:http";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { createAnthropicMessages } from "../../src/claude/anthropic-client.js";

type Handler = (
	index: number,
) => { status: number; body: unknown } | { status: 200; sse: string } | "hang";

const okBody = {
	id: "msg_1",
	type: "message",
	role: "assistant",
	model: "claude-sonnet-5-5",
	content: [{ type: "text", text: "pong" }],
	stop_reason: "end_turn",
	stop_sequence: null,
	usage: { input_tokens: 3, output_tokens: 4 },
};

const sseEvent = (type: string, data: Record<string, unknown>): string =>
	`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const streamBody = [
	sseEvent("message_start", {
		message: {
			id: "msg_1",
			type: "message",
			role: "assistant",
			model: "claude-sonnet-5-5",
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: {
				input_tokens: 3,
				output_tokens: 0,
				cache_creation_input_tokens: 5,
				cache_read_input_tokens: 6,
			},
		},
	}),
	sseEvent("content_block_start", {
		index: 0,
		content_block: { type: "text", text: "" },
	}),
	sseEvent("content_block_delta", {
		index: 0,
		delta: { type: "text_delta", text: "po" },
	}),
	sseEvent("content_block_delta", {
		index: 0,
		delta: { type: "text_delta", text: "ng" },
	}),
	sseEvent("content_block_stop", { index: 0 }),
	sseEvent("message_delta", {
		delta: { stop_reason: "end_turn", stop_sequence: null },
		usage: { output_tokens: 4 },
	}),
	sseEvent("message_stop", {}),
].join("");

const servers: Server[] = [];

const fakeAnthropic = async (handler: Handler) => {
	const requests: {
		url: string;
		headers: IncomingMessage["headers"];
		body: string;
	}[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			requests.push({
				url: String(req.url),
				headers: req.headers,
				body: Buffer.concat(chunks).toString(),
			});
			const outcome = handler(requests.length - 1);
			if (outcome === "hang") return;
			res.statusCode = outcome.status;
			if ("sse" in outcome) {
				res.setHeader("content-type", "text/event-stream");
				res.end(outcome.sse);
				return;
			}
			res.setHeader("content-type", "application/json");
			res.end(JSON.stringify(outcome.body));
		});
	});
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (address === null || typeof address === "string")
		throw new Error("fake Anthropic server has no port");
	return { requests, baseURL: `http://127.0.0.1:${address.port}` };
};

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map(
			(server) =>
				new Promise((resolve) => {
					server.closeAllConnections();
					server.close(resolve);
				}),
		),
	);
});

const params = {
	model: "claude-sonnet-5-5",
	max_tokens: 10,
	system: "SYS",
	output_config: { effort: "low" as const },
	messages: [{ role: "user" as const, content: "ping" }],
};

describe("createAnthropicMessages", () => {
	it("streams from /v1/messages and reports the text so far after every delta, then returns the final message", async () => {
		const { requests, baseURL } = await fakeAnthropic(() => ({
			status: 200,
			sse: streamBody,
		}));
		const api = createAnthropicMessages({
			apiKey: "sk-test",
			baseURL,
			timeoutMs: 1000,
			maxRetries: 0,
		});
		const seen: string[] = [];

		const response = await api.stream(params, (text) => seen.push(text));

		expect(seen).toEqual(["po", "pong"]);
		expect(response.content).toEqual([{ type: "text", text: "pong" }]);
		expect(response.stop_reason).toBe("end_turn");
		expect(response.usage).toMatchObject({
			input_tokens: 3,
			output_tokens: 4,
			cache_creation_input_tokens: 5,
			cache_read_input_tokens: 6,
		});
		expect(requests[0]?.url).toBe("/v1/messages");
		expect(JSON.parse(requests[0]?.body ?? "{}")).toEqual({
			...params,
			stream: true,
		});
	});

	it("posts to /v1/messages with the API key as a bearer token and the request body", async () => {
		const { requests, baseURL } = await fakeAnthropic(() => ({
			status: 200,
			body: okBody,
		}));
		const api = createAnthropicMessages({
			apiKey: "sk-test",
			baseURL,
			timeoutMs: 1000,
			maxRetries: 0,
		});

		const response = await api.create(params);

		expect(response.content).toEqual([{ type: "text", text: "pong" }]);
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toBe("/v1/messages");
		expect(requests[0]?.headers.authorization).toBe("Bearer sk-test");
		expect(JSON.parse(requests[0]?.body ?? "{}")).toEqual(params);
	});

	it("retries a transient server error and then succeeds", async () => {
		const { requests, baseURL } = await fakeAnthropic((index) =>
			index === 0
				? {
						status: 529,
						body: {
							type: "error",
							error: { type: "overloaded_error", message: "busy" },
						},
					}
				: { status: 200, body: okBody },
		);
		const api = createAnthropicMessages({
			apiKey: "sk-test",
			baseURL,
			timeoutMs: 5000,
			maxRetries: 1,
		});

		const response = await api.create(params);

		expect(response.stop_reason).toBe("end_turn");
		expect(requests).toHaveLength(2);
	});

	it("gives up after the configured number of retries", async () => {
		const { requests, baseURL } = await fakeAnthropic(() => ({
			status: 500,
			body: { type: "error", error: { type: "api_error", message: "boom" } },
		}));
		const api = createAnthropicMessages({
			apiKey: "sk-test",
			baseURL,
			timeoutMs: 5000,
			maxRetries: 0,
		});

		await expect(api.create(params)).rejects.toBeInstanceOf(
			Anthropic.InternalServerError,
		);
		expect(requests).toHaveLength(1);
	});

	it("times out a request that never completes", async () => {
		const { baseURL } = await fakeAnthropic(() => "hang");
		const api = createAnthropicMessages({
			apiKey: "sk-test",
			baseURL,
			timeoutMs: 50,
			maxRetries: 0,
		});

		await expect(api.create(params)).rejects.toBeInstanceOf(
			Anthropic.APIConnectionTimeoutError,
		);
	});
});
