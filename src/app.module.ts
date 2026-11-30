import { Module } from "@nestjs/common";
import { BotModule } from "./bot/bot.module.js";
import { ConfigModule } from "./config/config.module.js";
import { HealthModule } from "./health/health.module.js";
import { InfraModule } from "./infra/infra.module.js";

@Module({ imports: [ConfigModule, InfraModule, HealthModule, BotModule] })
export class AppModule {}
