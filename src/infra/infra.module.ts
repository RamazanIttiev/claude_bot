import {
	Global,
	Inject,
	Logger,
	Module,
	type OnApplicationShutdown,
} from "@nestjs/common";
import { createClient } from "redis";
import type { DataSource } from "typeorm";
import { APP_CONFIG } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { createDataSource } from "../database/data-source.js";

export const DATA_SOURCE = Symbol("DATA_SOURCE");
export const REDIS_CLIENT = Symbol("REDIS_CLIENT");

type Closable = { close(): Promise<void> };

class InfraLifecycle implements OnApplicationShutdown {
	constructor(
		@Inject(DATA_SOURCE) private readonly dataSource: DataSource,
		@Inject(REDIS_CLIENT) private readonly redis: Closable,
	) {}

	async onApplicationShutdown(): Promise<void> {
		await this.redis.close();
		await this.dataSource.destroy();
	}
}

@Global()
@Module({
	providers: [
		{
			provide: DATA_SOURCE,
			inject: [APP_CONFIG],
			useFactory: (config: AppConfig): Promise<DataSource> =>
				createDataSource({
					url: config.databaseUrl,
					migrationsRun: true,
				}).initialize(),
		},
		{
			provide: REDIS_CLIENT,
			inject: [APP_CONFIG],
			useFactory: (config: AppConfig) => {
				const logger = new Logger("Redis");
				return createClient({ url: config.redisUrl })
					.on("error", (error: Error) =>
						logger.error("Redis client error", { error: error.message }),
					)
					.connect();
			},
		},
		InfraLifecycle,
	],
	exports: [DATA_SOURCE, REDIS_CLIENT],
})
export class InfraModule {}
