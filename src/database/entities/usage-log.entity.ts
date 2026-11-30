import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";
import { bigintCredits, telegramId } from "./transformers.js";

@Entity({ name: "usage_log" })
export class UsageLogEntity {
	@PrimaryGeneratedColumn({ type: "bigint" })
	id!: string;

	@Column({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@Column({ type: "text" })
	model!: string;

	@Column({ name: "input_tokens", type: "integer" })
	inputTokens!: number;

	@Column({ name: "output_tokens", type: "integer" })
	outputTokens!: number;

	@Column({ name: "cache_creation_input_tokens", type: "integer" })
	cacheCreationInputTokens!: number;

	@Column({ name: "cache_read_input_tokens", type: "integer" })
	cacheReadInputTokens!: number;

	@Column({ name: "cost_credits", type: "bigint", transformer: bigintCredits })
	costCredits!: bigint;

	@Column({
		name: "charged_credits",
		type: "bigint",
		transformer: bigintCredits,
	})
	chargedCredits!: bigint;

	@Column({ type: "text", default: "paid" })
	tier!: "free" | "paid" | "owner";

	@Column({ name: "created_at", type: "timestamptz", default: () => "now()" })
	createdAt!: Date;
}
