import { Column, Entity, PrimaryColumn } from "typeorm";
import { telegramId } from "./transformers.js";

@Entity({ name: "premium_access" })
export class PremiumAccessEntity {
	@PrimaryColumn({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@Column({ name: "expires_at", type: "timestamptz" })
	expiresAt!: Date;
}
