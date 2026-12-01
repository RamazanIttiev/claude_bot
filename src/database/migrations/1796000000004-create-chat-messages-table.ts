import {
	type MigrationInterface,
	type QueryRunner,
	Table,
	TableIndex,
} from "typeorm";

export class CreateChatMessagesTable1796000000004
	implements MigrationInterface
{
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.createTable(
			new Table({
				name: "chat_messages",
				columns: [
					{
						name: "id",
						type: "bigint",
						isPrimary: true,
						isGenerated: true,
						generationStrategy: "increment",
					},
					{ name: "user_id", type: "bigint" },
					{ name: "role", type: "text" },
					{ name: "content", type: "text" },
					{
						name: "created_at",
						type: "timestamptz",
						default: "now()",
					},
				],
				checks: [
					{
						name: "chat_messages_role_valid",
						expression: "role IN ('user', 'assistant')",
					},
				],
			}),
		);
		await queryRunner.createIndex(
			"chat_messages",
			new TableIndex({
				name: "chat_messages_user_id_id",
				columnNames: ["user_id", "id"],
			}),
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.dropTable("chat_messages");
	}
}
