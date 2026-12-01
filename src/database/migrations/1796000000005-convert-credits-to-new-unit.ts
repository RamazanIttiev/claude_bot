import type { MigrationInterface, QueryRunner } from "typeorm";

export class ConvertCreditsToNewUnit1796000000005
	implements MigrationInterface
{
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("UPDATE balances SET credits = credits / 100");
		await queryRunner.query(
			"UPDATE payments SET credits = GREATEST(credits / 100, 1)",
		);
		await queryRunner.query(
			"UPDATE usage_log SET cost_credits = cost_credits / 100, charged_credits = charged_credits / 100",
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("UPDATE balances SET credits = credits * 100");
		await queryRunner.query("UPDATE payments SET credits = credits * 100");
		await queryRunner.query(
			"UPDATE usage_log SET cost_credits = cost_credits * 100, charged_credits = charged_credits * 100",
		);
	}
}
