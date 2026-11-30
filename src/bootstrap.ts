import "reflect-metadata";
import { ConsoleLogger, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { APP_CONFIG } from "./config/config.module.js";
import type { AppConfig } from "./config/env.js";

export const bootstrap = async (): Promise<INestApplication> => {
	const app = await NestFactory.create(AppModule, {
		logger: new ConsoleLogger({ json: true }),
		abortOnError: false,
	});
	app.enableShutdownHooks();
	const config = app.get<AppConfig>(APP_CONFIG);
	await app.listen(config.port);
	return app;
};
