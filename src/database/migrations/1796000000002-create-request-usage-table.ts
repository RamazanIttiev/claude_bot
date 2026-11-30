import { type MigrationInterface, type QueryRunner, Table } from "typeorm";

export class CreateRequestUsageTable1796000000002
	implements MigrationInterface
{
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.createTable(
			new Table({
				name: "request_usage",
				columns: [
					{ name: "user_id", type: "bigint", isPrimary: true },
					{ name: "window_start", type: "timestamptz", isPrimary: true },
					{ name: "count", type: "integer" },
				],
				checks: [
					{
						name: "request_usage_count_non_negative",
						expression: "count >= 0",
					},
				],
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable("request_usage");
	}
}
