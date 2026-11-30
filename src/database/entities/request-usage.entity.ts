import { Column, Entity, PrimaryColumn } from "typeorm";
import { telegramId } from "./transformers.js";

@Entity({ name: "request_usage" })
export class RequestUsageEntity {
	@PrimaryColumn({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@PrimaryColumn({ name: "window_start", type: "timestamptz" })
	windowStart!: Date;

	@Column({ type: "integer" })
	count!: number;
}
