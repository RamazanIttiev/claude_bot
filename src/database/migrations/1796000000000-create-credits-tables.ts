import {
	type MigrationInterface,
	type QueryRunner,
	Table,
	TableIndex,
} from "typeorm";

export class CreateCreditsTables1796000000000 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.createTable(
			new Table({
				name: "balances",
				columns: [
					{ name: "user_id", type: "bigint", isPrimary: true },
					{ name: "credits", type: "bigint" },
					{
						name: "updated_at",
						type: "timestamptz",
						default: "now()",
					},
				],
				checks: [
					{ name: "balances_credits_non_negative", expression: "credits >= 0" },
				],
			}),
		);
		await queryRunner.createTable(
			new Table({
				name: "usage_log",
				columns: [
					{
						name: "id",
						type: "bigint",
						isPrimary: true,
						isGenerated: true,
						generationStrategy: "increment",
					},
					{ name: "user_id", type: "bigint" },
					{ name: "model", type: "text" },
					{ name: "input_tokens", type: "integer" },
					{ name: "output_tokens", type: "integer" },
					{ name: "cache_creation_input_tokens", type: "integer" },
					{ name: "cache_read_input_tokens", type: "integer" },
					{ name: "cost_credits", type: "bigint" },
					{ name: "charged_credits", type: "bigint" },
					{ name: "created_at", type: "timestamptz", default: "now()" },
				],
				indices: [
					new TableIndex({
						name: "usage_log_user_id_created_at",
						columnNames: ["user_id", "created_at"],
					}),
				],
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable("usage_log");
		await queryRunner.dropTable("balances");
	}
}
