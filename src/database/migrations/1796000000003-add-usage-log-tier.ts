import {
	type MigrationInterface,
	type QueryRunner,
	TableCheck,
	TableColumn,
} from "typeorm";

export class AddUsageLogTier1796000000003 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.addColumn(
			"usage_log",
			new TableColumn({ name: "tier", type: "text", default: "'paid'" }),
		);
		await queryRunner.createCheckConstraint(
			"usage_log",
			new TableCheck({
				name: "usage_log_tier_known",
				expression: "tier IN ('free', 'paid', 'owner')",
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropCheckConstraint("usage_log", "usage_log_tier_known");
		await queryRunner.dropColumn("usage_log", "tier");
	}
}
