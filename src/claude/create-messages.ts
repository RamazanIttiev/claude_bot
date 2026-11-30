import { createAnthropicMessages } from "./anthropic-client.js";
import type { MessagesApi } from "./claude-client.js";
import { createClaudeCodeMessages } from "./claude-code-messages.js";

export type ClaudeAuth =
	| { readonly kind: "api-key"; readonly apiKey: string }
	| { readonly kind: "subscription-token"; readonly token: string };

export const createMessages = ({
	auth,
	baseURL,
	command,
	timeoutMs,
	maxRetries,
}: {
	readonly auth: ClaudeAuth;
	readonly baseURL?: string;
	readonly command?: string;
	readonly timeoutMs: number;
	readonly maxRetries: number;
}): MessagesApi =>
	auth.kind === "api-key"
		? createAnthropicMessages({
				apiKey: auth.apiKey,
				...(baseURL && { baseURL }),
				timeoutMs,
				maxRetries,
			})
		: createClaudeCodeMessages({
				oauthToken: auth.token,
				timeoutMs,
				...(command && { command }),
			});
