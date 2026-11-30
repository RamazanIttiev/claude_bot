import { Column, Entity, PrimaryColumn } from "typeorm";
import { bigintCredits, telegramId } from "./transformers.js";

@Entity({ name: "balances" })
export class BalanceEntity {
	@PrimaryColumn({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@Column({ type: "bigint", transformer: bigintCredits })
	credits!: bigint;

	@Column({ name: "updated_at", type: "timestamptz", default: () => "now()" })
	updatedAt!: Date;
}
