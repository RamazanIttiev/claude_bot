import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateCreditsTables1796000000000 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			CREATE TABLE balances (
				user_id bigint PRIMARY KEY,
				credits bigint NOT NULL CONSTRAINT balances_credits_non_negative CHECK (credits >= 0),
				updated_at timestamptz NOT NULL DEFAULT now()
			)
		`);
		await queryRunner.query(`
			CREATE TABLE usage_log (
				id bigserial PRIMARY KEY,
				user_id bigint NOT NULL,
				model text NOT NULL,
				input_tokens integer NOT NULL,
				output_tokens integer NOT NULL,
				cache_creation_input_tokens integer NOT NULL,
				cache_read_input_tokens integer NOT NULL,
				cost_credits bigint NOT NULL,
				charged_credits bigint NOT NULL,
				created_at timestamptz NOT NULL DEFAULT now()
			)
		`);
		await queryRunner.query(
			"CREATE INDEX usage_log_user_id_created_at ON usage_log (user_id, created_at)",
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("DROP TABLE usage_log");
		await queryRunner.query("DROP TABLE balances");
	}
}
