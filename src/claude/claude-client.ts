import type { Tier } from "../credits/billing.js";

export const CLAUDE_CLIENT = Symbol("CLAUDE_CLIENT");

export type ChatMessage = {
	readonly role: "user" | "assistant";
	readonly content: string;
};

export type CompletionRequest = {
	readonly tier: Tier;
	readonly system: string;
	readonly messages: readonly ChatMessage[];
	readonly onText?: (textSoFar: string) => void;
};

export type Usage = {
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly cacheCreationInputTokens: number;
	readonly cacheReadInputTokens: number;
};

export type Completion = {
	readonly text: string;
	readonly stopReason: string | null;
	readonly usage: Usage;
};

export type ClaudeClient = {
	complete(request: CompletionRequest): Promise<Completion>;
};

export type MessagesResponse = {
	readonly content: readonly {
		readonly type: string;
		readonly text?: string;
	}[];
	readonly stop_reason: string | null;
	readonly usage: {
		readonly input_tokens: number;
		readonly output_tokens: number;
		readonly cache_creation_input_tokens: number | null;
		readonly cache_read_input_tokens: number | null;
	};
};

export type MessagesParams = {
	readonly model: string;
	readonly max_tokens: number;
	readonly system: string;
	readonly messages: readonly ChatMessage[];
	readonly output_config: { readonly effort: "low" };
};

export type MessagesApi = {
	create(params: MessagesParams): Promise<MessagesResponse>;
	stream(
		params: MessagesParams,
		onText: (textSoFar: string) => void,
	): Promise<MessagesResponse>;
};

export const createClaudeClient = ({
	messages,
	models,
	maxOutputTokens,
}: {
	readonly messages: MessagesApi;
	readonly models: Record<Tier, string>;
	readonly maxOutputTokens: number;
}): ClaudeClient => ({
	complete: async ({ tier, system, messages: history, onText }) => {
		const params: MessagesParams = {
			model: models[tier],
			max_tokens: maxOutputTokens,
			system,
			messages: history,
			output_config: { effort: "low" },
		};
		const response = onText
			? await messages.stream(params, onText)
			: await messages.create(params);
		return {
			text: response.content
				.filter((block) => block.type === "text")
				.map((block) => block.text)
				.join(""),
			stopReason: response.stop_reason,
			usage: {
				inputTokens: response.usage.input_tokens,
				outputTokens: response.usage.output_tokens,
				cacheCreationInputTokens:
					response.usage.cache_creation_input_tokens ?? 0,
				cacheReadInputTokens: response.usage.cache_read_input_tokens ?? 0,
			},
		};
	},
});
