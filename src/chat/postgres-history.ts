import type { DataSource } from "typeorm";
import { ChatMessageEntity } from "../database/entities/index.js";
import type { HistoryStore } from "./history.js";

export const createPostgresHistory = ({
	database,
}: {
	readonly database: Pick<DataSource, "getRepository">;
}): HistoryStore => {
	const messages = () => database.getRepository(ChatMessageEntity);
	return {
		load: async (userId) =>
			(await messages().find({ where: { userId }, order: { id: "ASC" } })).map(
				({ role, content }) => ({ role, content }),
			),
		append: async (userId, newMessages) => {
			if (newMessages.length === 0) return;
			await messages().insert(
				newMessages.map(({ role, content }) => ({ userId, role, content })),
			);
		},
		clear: async (userId) => {
			await messages().delete({ userId });
		},
	};
};
