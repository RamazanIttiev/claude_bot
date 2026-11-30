import { DataSource } from "typeorm";
import { entities } from "./entities/index.js";
import { CreateCreditsTables1796000000000 } from "./migrations/1796000000000-create-credits-tables.js";
import { CreatePaymentsTable1796000000001 } from "./migrations/1796000000001-create-payments-table.js";
import { CreateRequestUsageTable1796000000002 } from "./migrations/1796000000002-create-request-usage-table.js";
import { CreatePremiumTables1796000000003 } from "./migrations/1796000000003-create-premium-tables.js";

export const createDataSource = ({
	url,
	migrationsRun = false,
}: {
	readonly url: string;
	readonly migrationsRun?: boolean;
}): DataSource =>
	new DataSource({
		type: "postgres",
		url,
		entities,
		synchronize: false,
		migrationsRun,
		migrations: [
			CreateCreditsTables1796000000000,
			CreatePaymentsTable1796000000001,
			CreateRequestUsageTable1796000000002,
			CreatePremiumTables1796000000003,
		],
	});
