import {
	type MigrationInterface,
	type QueryRunner,
	Table,
	TableIndex,
} from "typeorm";

export class CreatePaymentsTable1796000000001 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.createTable(
			new Table({
				name: "payments",
				columns: [
					{
						name: "telegram_payment_charge_id",
						type: "text",
						isPrimary: true,
					},
					{ name: "user_id", type: "bigint" },
					{ name: "stars", type: "integer" },
					{ name: "credits", type: "bigint" },
					{ name: "payload", type: "text" },
					{ name: "created_at", type: "timestamptz", default: "now()" },
				],
				checks: [
					{ name: "payments_stars_positive", expression: "stars > 0" },
					{ name: "payments_credits_positive", expression: "credits > 0" },
				],
				indices: [
					new TableIndex({
						name: "payments_user_id_created_at",
						columnNames: ["user_id", "created_at"],
					}),
				],
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable("payments");
	}
}
