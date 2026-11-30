import Anthropic from "@anthropic-ai/sdk";
import type { MessagesApi } from "./claude-client.js";

export const createAnthropicMessages = ({
	apiKey,
	baseURL,
	timeoutMs,
	maxRetries,
}: {
	readonly apiKey: string;
	readonly baseURL?: string;
	readonly timeoutMs: number;
	readonly maxRetries: number;
}): MessagesApi => {
	const sdk = new Anthropic({
		apiKey,
		timeout: timeoutMs,
		maxRetries,
		...(baseURL && { baseURL }),
	});
	return {
		create: (params) =>
			sdk.messages.create({ ...params, messages: [...params.messages] }),
	};
};
