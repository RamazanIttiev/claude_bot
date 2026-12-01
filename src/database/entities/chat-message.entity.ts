import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import { telegramId } from "./transformers.js";

@Entity({ name: "chat_messages" })
export class ChatMessageEntity {
	@PrimaryGeneratedColumn({ type: "bigint" })
	id!: string;

	@Column({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@Column({ type: "text" })
	role!: "user" | "assistant";

	@Column({ type: "text" })
	content!: string;

	@Column({ name: "created_at", type: "timestamptz", default: () => "now()" })
	createdAt!: Date;
}
