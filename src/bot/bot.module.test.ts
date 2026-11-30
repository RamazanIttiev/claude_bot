import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Bot } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_CLIENT, type ClaudeClient } from "../claude/claude-client.js";
import { APP_CONFIG, ConfigModule } from "../config/config.module.js";
import type { AppConfig } from "../config/env.js";
import { BOT, BotModule } from "./bot.module.js";

const config: AppConfig = {
	port: 0,
	telegramBotToken: "123:abc",
	anthropicApiKey: "sk-test",
	databaseUrl: "postgres://x",
	redisUrl: "redis://x",
	ownerTelegramIds: [1],
	claudeModel: "claude-sonnet-5-5",
	maxOutputTokens: 1000,
	maxInputChars: 4000,
	historyMaxMessages: 20,
	systemPrompt: "SYS",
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

	it("answers an owner's text message through Claude with the configured prompt", async () => {
		const complete = vi.fn<ClaudeClient["complete"]>(async () => ({
			text: "from claude",
			stopReason: "end_turn",
			usage: {
				inputTokens: 1,
				outputTokens: 1,
				cacheCreationInputTokens: 0,
				cacheReadInputTokens: 0,
			},
		}));
		const moduleRef = await Test.createTestingModule({
			imports: [ConfigModule, BotModule],
		})
			.overrideProvider(APP_CONFIG)
			.useValue(config)
			.overrideProvider(CLAUDE_CLIENT)
			.useValue({ complete })
			.compile();
		const bot = moduleRef.get<Bot>(BOT);
		const sent: { method: string; payload: Record<string, unknown> }[] = [];
		bot.api.config.use(async (_prev, method, payload) => {
			sent.push({ method, payload: { ...payload } });
			return {
				ok: true as const,
				result: (method === "getMe"
					? { id: 99, is_bot: true, first_name: "T", username: "t_bot" }
					: method === "sendMessage"
						? { message_id: 42 }
						: true) as never,
			};
		});

		await bot.init();

		await bot.handleUpdate({
			update_id: 1,
			message: {
				message_id: 1,
				date: 0,
				chat: { id: 1, type: "private", first_name: "O" },
				from: { id: 1, is_bot: false, first_name: "O" },
				text: "hello claude",
			},
		});

		expect(complete).toHaveBeenCalledExactlyOnceWith({
			system: "SYS",
			messages: [{ role: "user", content: "hello claude" }],
		});
		expect(sent.at(-1)).toEqual({
			method: "editMessageText",
			payload: expect.objectContaining({
				chat_id: 1,
				message_id: 42,
				text: "from claude",
			}),
		});
	});
});
