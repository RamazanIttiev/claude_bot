import type { ChatMessage } from "../claude/claude-client.js";

export const HISTORY_STORE = Symbol("HISTORY_STORE");

export type HistoryStore = {
	load(userId: number): Promise<readonly ChatMessage[]>;
	append(userId: number, messages: readonly ChatMessage[]): Promise<void>;
	clear(userId: number): Promise<void>;
};

export const createInMemoryHistory = (): HistoryStore => {
	const byUser = new Map<number, readonly ChatMessage[]>();
	return {
		load: async (userId) => byUser.get(userId) ?? [],
		append: async (userId, messages) => {
			byUser.set(userId, [...(byUser.get(userId) ?? []), ...messages]);
		},
		clear: async (userId) => {
			byUser.delete(userId);
		},
	};
};
