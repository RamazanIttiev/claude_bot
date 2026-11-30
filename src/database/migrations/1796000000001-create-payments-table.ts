import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreatePaymentsTable1796000000001 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(`
			CREATE TABLE payments (
				telegram_payment_charge_id text PRIMARY KEY,
				user_id bigint NOT NULL,
				stars integer NOT NULL CONSTRAINT payments_stars_positive CHECK (stars > 0),
				credits bigint NOT NULL CONSTRAINT payments_credits_positive CHECK (credits > 0),
				payload text NOT NULL,
				created_at timestamptz NOT NULL DEFAULT now()
			)
		`);
		await queryRunner.query(
			"CREATE INDEX payments_user_id_created_at ON payments (user_id, created_at)",
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query("DROP TABLE payments");
	}
}
