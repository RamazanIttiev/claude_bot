import { Column, Entity, PrimaryColumn } from "typeorm";
import { telegramId } from "./transformers.js";

@Entity({ name: "premium_payments" })
export class PremiumPaymentEntity {
	@PrimaryColumn({ name: "telegram_payment_charge_id", type: "text" })
	telegramPaymentChargeId!: string;

	@Column({ name: "user_id", type: "bigint", transformer: telegramId })
	userId!: number;

	@Column({ type: "integer" })
	stars!: number;

	@Column({ type: "text" })
	payload!: string;

	@Column({ name: "created_at", type: "timestamptz", default: () => "now()" })
	createdAt!: Date;
}
