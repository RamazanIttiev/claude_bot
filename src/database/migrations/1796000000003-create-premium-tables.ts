import { type MigrationInterface, type QueryRunner, Table } from "typeorm";

export class CreatePremiumTables1796000000003 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.createTable(
			new Table({
				name: "premium_payments",
				columns: [
					{
						name: "telegram_payment_charge_id",
						type: "text",
						isPrimary: true,
					},
					{ name: "user_id", type: "bigint" },
					{ name: "stars", type: "integer" },
					{ name: "payload", type: "text" },
					{
						name: "created_at",
						type: "timestamptz",
						default: "now()",
					},
				],
				checks: [
					{
						name: "premium_payments_stars_positive",
						expression: "stars > 0",
					},
				],
			}),
		);
		await queryRunner.createTable(
			new Table({
				name: "premium_access",
				columns: [
					{ name: "user_id", type: "bigint", isPrimary: true },
					{ name: "expires_at", type: "timestamptz" },
				],
			}),
		);
		await queryRunner.createTable(
			new Table({
				name: "daily_request_usage",
				columns: [
					{ name: "user_id", type: "bigint", isPrimary: true },
					{ name: "window_start", type: "timestamptz", isPrimary: true },
					{ name: "count", type: "integer" },
				],
				checks: [
					{
						name: "daily_request_usage_count_non_negative",
						expression: "count >= 0",
					},
				],
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable("daily_request_usage");
		await queryRunner.dropTable("premium_access");
		await queryRunner.dropTable("premium_payments");
	}
}
