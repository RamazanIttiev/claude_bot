import { describe, expect, it, vi } from "vitest";
import {
	type CompletionRequest,
	createClaudeClient,
	type MessagesApi,
	type MessagesResponse,
} from "../../src/claude/claude-client.js";

const response = (
	overrides: Partial<MessagesResponse> = {},
): MessagesResponse => ({
	content: [{ type: "text", text: "Hi there" }],
	stop_reason: "end_turn",
	usage: {
		input_tokens: 10,
		output_tokens: 5,
		cache_creation_input_tokens: 3,
		cache_read_input_tokens: 2,
	},
	...overrides,
});

const setup = (reply: MessagesResponse = response()) => {
	const create = vi.fn<MessagesApi["create"]>(async () => reply);
	const stream = vi.fn<MessagesApi["stream"]>(async (_params, onText) => {
		onText("Hi");
		onText("Hi there");
		return reply;
	});
	const client = createClaudeClient({
		messages: { create, stream },
		models: { paid: "claude-sonnet-5-5", free: "claude-haiku-5-5" },
		maxOutputTokens: 1000,
	});
	return { create, stream, client };
};

const request: CompletionRequest = {
	tier: "paid",
	system: "Be kind.",
	messages: [{ role: "user", content: "Hello" }],
};

describe("createClaudeClient", () => {
	it("streams the reply when the caller wants to follow the text, and does not make a second request", async () => {
		const { create, stream, client } = setup();
		const seen: string[] = [];

		const reply = await client.complete({
			...request,
			onText: (text) => seen.push(text),
		});

		expect(stream).toHaveBeenCalledExactlyOnceWith(
			{
				model: "claude-sonnet-5-5",
				max_tokens: 1000,
				system: "Be kind.",
				messages: [{ role: "user", content: "Hello" }],
				output_config: { effort: "low" },
			},
			expect.any(Function),
		);
		expect(create).not.toHaveBeenCalled();
		expect(seen).toEqual(["Hi", "Hi there"]);
		expect(reply).toEqual({
			text: "Hi there",
			stopReason: "end_turn",
			usage: {
				inputTokens: 10,
				outputTokens: 5,
				cacheCreationInputTokens: 3,
				cacheReadInputTokens: 2,
			},
		});
	});

	it("does not stream when nobody follows the text", async () => {
		const { create, stream, client } = setup();

		await client.complete(request);

		expect(create).toHaveBeenCalledOnce();
		expect(stream).not.toHaveBeenCalled();
	});

	it("sends the paid model, token cap, system prompt and messages", async () => {
		const { create, client } = setup();

		await client.complete(request);

		expect(create).toHaveBeenCalledExactlyOnceWith({
			model: "claude-sonnet-5-5",
			max_tokens: 1000,
			system: "Be kind.",
			messages: [{ role: "user", content: "Hello" }],
			output_config: { effort: "low" },
		});
	});

	it.each(["paid", "free"] as const)(
		"asks for low effort on a %s request, so the model does not think for seconds before the first word",
		async (tier) => {
			const { create, client } = setup();

			await client.complete({ ...request, tier });

			expect(create).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ output_config: { effort: "low" } }),
			);
		},
	);

	it("sends the free model for a free request", async () => {
		const { create, client } = setup();

		await client.complete({ ...request, tier: "free" });

		expect(create).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ model: "claude-haiku-5-5" }),
		);
	});

	it("returns the reply text and the stop reason", async () => {
		const { client } = setup();

		const reply = await client.complete(request);

		expect(reply.text).toBe("Hi there");
		expect(reply.stopReason).toBe("end_turn");
	});

	it("extracts every usage field from the response", async () => {
		const { client } = setup();

		const reply = await client.complete(request);

		expect(reply.usage).toEqual({
			inputTokens: 10,
			outputTokens: 5,
			cacheCreationInputTokens: 3,
			cacheReadInputTokens: 2,
		});
	});

	it("treats missing cache counters as zero", async () => {
		const { client } = setup(
			response({
				usage: {
					input_tokens: 1,
					output_tokens: 2,
					cache_creation_input_tokens: null,
					cache_read_input_tokens: null,
				},
			}),
		);

		const reply = await client.complete(request);

		expect(reply.usage.cacheCreationInputTokens).toBe(0);
		expect(reply.usage.cacheReadInputTokens).toBe(0);
	});

	it("keeps only text blocks, in order, ignoring thinking blocks", async () => {
		const { client } = setup(
			response({
				content: [
					{ type: "thinking" },
					{ type: "text", text: "One " },
					{ type: "text", text: "two" },
				],
			}),
		);

		const reply = await client.complete(request);

		expect(reply.text).toBe("One two");
	});

	it("ignores non-text blocks even when they carry a text field", async () => {
		const { client } = setup(
			response({
				content: [
					{ type: "tool_use", text: "hidden" },
					{ type: "text", text: "shown" },
				],
			}),
		);

		const reply = await client.complete(request);

		expect(reply.text).toBe("shown");
	});

	it("returns empty text when the reply has no text block", async () => {
		const { client } = setup(response({ content: [], stop_reason: "refusal" }));

		const reply = await client.complete(request);

		expect(reply.text).toBe("");
		expect(reply.stopReason).toBe("refusal");
	});

	it("reports a missing stop reason as null", async () => {
		const { client } = setup(response({ stop_reason: null }));

		const reply = await client.complete(request);

		expect(reply.stopReason).toBeNull();
	});

	it("lets API errors reach the caller", async () => {
		const create = vi
			.fn<MessagesApi["create"]>()
			.mockRejectedValue(new Error("down"));
		const client = createClaudeClient({
			messages: { create, stream: vi.fn<MessagesApi["stream"]>() },
			models: { paid: "m", free: "m" },
			maxOutputTokens: 1,
		});

		await expect(client.complete(request)).rejects.toThrowError("down");
	});

	it("lets streaming errors reach the caller", async () => {
		const stream = vi
			.fn<MessagesApi["stream"]>()
			.mockRejectedValue(new Error("cut off"));
		const client = createClaudeClient({
			messages: { create: vi.fn<MessagesApi["create"]>(), stream },
			models: { paid: "m", free: "m" },
			maxOutputTokens: 1,
		});

		await expect(
			client.complete({ ...request, onText: () => undefined }),
		).rejects.toThrowError("cut off");
	});
});
