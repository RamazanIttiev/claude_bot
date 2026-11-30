import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Bot } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_CONFIG, ConfigModule } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { BotModule } from "./bot.module.js";

const config: AppConfig = {
	port: 0,
	telegramBotToken: "123:abc",
	anthropicApiKey: "sk-test",
	databaseUrl: "postgres://x",
	redisUrl: "redis://x",
	ownerTelegramIds: [1],
};

const compile = async () => {
	const moduleRef = await Test.createTestingModule({
		imports: [ConfigModule, BotModule],
	})
		.overrideProvider(APP_CONFIG)
		.useValue(config)
		.compile();
	return moduleRef.createNestApplication();
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("BotModule", () => {
	it("starts long polling on bootstrap and stops it on shutdown", async () => {
		const start = vi
			.spyOn(Bot.prototype, "start")
			.mockReturnValue(new Promise(() => {}));
		const stop = vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		const app = await compile();

		await app.init();
		expect(start).toHaveBeenCalledOnce();
		expect(stop).not.toHaveBeenCalled();

		await app.close();
		expect(stop).toHaveBeenCalledOnce();
	});

	it("logs a polling failure instead of crashing the process", async () => {
		vi.spyOn(Bot.prototype, "start").mockRejectedValue(
			new Error("401: Unauthorized"),
		);
		vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		const error = vi.spyOn(Logger.prototype, "error").mockReturnValue();
		const app = await compile();

		await app.init();
		await vi.waitFor(() =>
			expect(error).toHaveBeenCalledWith("Long polling stopped", {
				error: "Error: 401: Unauthorized",
			}),
		);
		await app.close();
	});
});
