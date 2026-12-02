import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Api, Bot } from "grammy";
import type { Update } from "grammy/types";
import type { DataSource } from "typeorm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT, BotModule } from "../../src/bot/bot.module.js";
import {
	CLAUDE_CLIENT,
	type ClaudeClient,
} from "../../src/claude/claude-client.js";
import { APP_CONFIG, ConfigModule } from "../../src/config/config.module.js";
import type { AppConfig } from "../../src/config/env.js";
import {
	DATA_SOURCE,
	InfraModule,
	REDIS_CLIENT,
} from "../../src/infra/infra.module.js";
import { ALREADY_CREDITED_MESSAGE } from "../../src/payments/payment-handlers.js";
import {
	balances,
	clearTables,
	seedBalance,
	usageRows,
} from "../support/db.js";
import { testDatabaseUrl } from "../support/test-database.js";

const config: AppConfig = {
	port: 0,
	telegramBotToken: "123:abc",
	claudeAuth: { kind: "api-key", apiKey: "sk-test" },
	databaseUrl: testDatabaseUrl(),
	redisUrl: "redis://localhost:6379",
	ownerTelegramIds: [1],
	ownersUnlimited: true,
	paidModel: "claude-sonnet-5-5",
	freeModel: "claude-haiku-5-5",
	maxOutputTokens: 1000,
	maxInputChars: 4000,
	historyMaxMessages: 20,
	freeHistoryMaxMessages: 3,
	systemPrompt: "SYS",
	paidRates: {
		inputPerMillion: 2_000_000,
		outputPerMillion: 10_000_000,
		cacheWritePerMillion: 0,
		cacheReadPerMillion: 0,
	},
	freeRates: {
		inputPerMillion: 100_000,
		outputPerMillion: 500_000,
		cacheWritePerMillion: 0,
		cacheReadPerMillion: 0,
	},
	telegramEnvironment: "prod",
	packs: [{ stars: 100, credits: 1_000_000n }],
	paySupportText: "support",
	termsText: "terms",
	freeWeeklyRequests: 2,
	rateLimit: { limit: 10, windowMs: 60_000 },
};

const stubMenu = () => ({
	setMyCommands: vi
		.spyOn(Api.prototype, "setMyCommands")
		.mockResolvedValue(true),
	setChatMenuButton: vi
		.spyOn(Api.prototype, "setChatMenuButton")
		.mockResolvedValue(true),
});

const compile = async () => {
	if (!vi.isMockFunction(Api.prototype.setMyCommands)) stubMenu();
	const moduleRef = await Test.createTestingModule({
		imports: [ConfigModule, InfraModule, BotModule],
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

	it("publishes the command menu before polling starts", async () => {
		const start = vi
			.spyOn(Bot.prototype, "start")
			.mockReturnValue(new Promise(() => {}));
		vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		const { setMyCommands, setChatMenuButton } = stubMenu();
		const app = await compile();

		await app.init();

		expect(setMyCommands).toHaveBeenCalledOnce();
		expect(setChatMenuButton).toHaveBeenCalledExactlyOnceWith({
			menu_button: { type: "commands" },
		});
		expect(setMyCommands.mock.invocationCallOrder[0]).toBeLessThan(
			start.mock.invocationCallOrder[0] ?? 0,
		);
		await app.close();
	});

	it("still starts polling when the command menu cannot be published", async () => {
		const start = vi
			.spyOn(Bot.prototype, "start")
			.mockReturnValue(new Promise(() => {}));
		vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		stubMenu().setMyCommands.mockRejectedValue(new Error("network down"));
		const error = vi.spyOn(Logger.prototype, "error").mockReturnValue();
		const app = await compile();

		await app.init();

		expect(start).toHaveBeenCalledOnce();
		expect(error).toHaveBeenCalledWith(
			"Registering the command menu failed",
			expect.objectContaining({
				error: expect.stringContaining("network down"),
			}),
		);
		await app.close();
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

	describe("end to end through the grammY pipeline", () => {
		const completion = {
			text: "from claude",
			stopReason: "end_turn",
			usage: {
				inputTokens: 1_000,
				outputTokens: 500,
				cacheCreationInputTokens: 0,
				cacheReadInputTokens: 0,
			},
		};

		const open = async (overrides: Partial<AppConfig> = {}) => {
			const complete = vi.fn<ClaudeClient["complete"]>(async () => completion);
			const moduleRef = await Test.createTestingModule({
				imports: [ConfigModule, InfraModule, BotModule],
			})
				.overrideProvider(APP_CONFIG)
				.useValue({ ...config, ...overrides })
				.overrideProvider(CLAUDE_CLIENT)
				.useValue({ complete })
				.compile();
			const bot = moduleRef.get<Bot>(BOT);
			const dataSource = moduleRef.get<DataSource>(DATA_SOURCE);
			const redis = moduleRef.get<{
				keys(pattern: string): Promise<string[]>;
				del(keys: string[]): Promise<number>;
			}>(REDIS_CLIENT);
			const staleKeys = await redis.keys("ratelimit:*");
			if (staleKeys.length > 0) await redis.del(staleKeys);
			await clearTables(dataSource);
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
			const say = (userId: number, text: string) =>
				bot.handleUpdate({
					update_id: 1,
					message: {
						message_id: 1,
						date: 0,
						chat: { id: userId, type: "private", first_name: "U" },
						from: { id: userId, is_bot: false, first_name: "U" },
						text,
					},
				});
			const update = (value: Update) => bot.handleUpdate(value);
			const lastText = () => sent.at(-1)?.payload.text;
			return { moduleRef, complete, dataSource, say, lastText, sent, update };
		};

		it("answers an owner through Claude with the configured prompt and logs the usage without charging", async () => {
			const { moduleRef, complete, dataSource, say, lastText } = await open();

			await say(1, "hello claude");

			expect(complete).toHaveBeenCalledExactlyOnceWith({
				tier: "paid",
				system: "SYS",
				messages: [{ role: "user", content: "hello claude" }],
			});
			expect(lastText()).toBe("from claude");
			expect(
				(await usageRows(dataSource)).map(
					({ user_id, model, cost_credits, charged_credits, tier }) => ({
						user_id,
						model,
						cost_credits,
						charged_credits,
						tier,
					}),
				),
			).toEqual([
				{
					user_id: "1",
					model: "claude-sonnet-5-5",
					cost_credits: "7000",
					charged_credits: "0",
					tier: "owner",
				},
			]);
			await moduleRef.close();
		});

		it("answers a free user within the weekly limit and logs the usage without charging", async () => {
			const { moduleRef, dataSource, say, lastText } = await open();

			await say(2, "hello");

			expect(lastText()).toBe("from claude");
			expect(
				(await usageRows(dataSource)).map(({ user_id, charged_credits }) => ({
					user_id,
					charged_credits,
				})),
			).toEqual([{ user_id: "2", charged_credits: "0" }]);
			await moduleRef.close();
		});

		it("refuses a free user past the weekly limit before calling Claude and says when it resets", async () => {
			const { moduleRef, complete, say, sent } = await open();
			await say(3, "one");
			await say(3, "two");

			await say(3, "three");

			expect(complete).toHaveBeenCalledTimes(2);
			expect(
				sent.find(
					(call) =>
						call.method === "editMessageText" &&
						String(call.payload.text).includes(
							"You have used all 2 free requests",
						),
				),
			).toBeDefined();
			expect(sent.at(-1)).toMatchObject({
				method: "sendMessage",
				payload: {
					text: "Choose a top-up:",
					reply_markup: {
						inline_keyboard: [
							[
								{
									text: "1,000,000 credits — ⭐100",
									callback_data: "topup:1000000",
								},
							],
						],
					},
				},
			});
			await moduleRef.close();
		});

		it("runs paid requests on the paid model at real cost while the balance lasts, then free requests on the free model, then stops", async () => {
			const { moduleRef, complete, dataSource, say, sent } = await open();
			await seedBalance(dataSource, 8, 10_000);

			await say(8, "paid one");
			await say(8, "paid two");
			await say(8, "free one");
			await say(8, "free two");
			await say(8, "nothing left");

			expect(complete.mock.calls.map(([request]) => request.tier)).toEqual([
				"paid",
				"paid",
				"free",
				"free",
			]);
			expect(
				(await usageRows(dataSource)).map(
					({ model, tier, cost_credits, charged_credits }) => ({
						model,
						tier,
						cost_credits,
						charged_credits,
					}),
				),
			).toEqual([
				{
					model: "claude-sonnet-5-5",
					tier: "paid",
					cost_credits: "7000",
					charged_credits: "7000",
				},
				{
					model: "claude-sonnet-5-5",
					tier: "paid",
					cost_credits: "7000",
					charged_credits: "3000",
				},
				{
					model: "claude-haiku-5-5",
					tier: "free",
					cost_credits: "350",
					charged_credits: "0",
				},
				{
					model: "claude-haiku-5-5",
					tier: "free",
					cost_credits: "350",
					charged_credits: "0",
				},
			]);
			expect(
				sent.filter(
					(call) =>
						call.method === "sendMessage" &&
						call.payload.text === "Choose a top-up:",
				),
			).toHaveLength(1);
			expect(
				sent.filter((call) => call.method === "editMessageText").at(-1)?.payload
					.text,
			).toContain("your balance is empty");
			expect((await balances(dataSource))[0]?.credits).toBe(0n);
			await moduleRef.close();
		});

		it("answers /account with the plan each user is on, from the real balance and free allowance", async () => {
			const { moduleRef, dataSource, sent, update } = await open();
			const account = (userId: number, updateId: number) =>
				update({
					update_id: updateId,
					message: {
						message_id: 4,
						date: 0,
						chat: { id: userId, type: "private", first_name: "U" },
						from: { id: userId, is_bot: false, first_name: "U" },
						text: "/account",
						entities: [{ type: "bot_command", offset: 0, length: 8 }],
					},
				});
			await seedBalance(dataSource, 8, 5_000);

			await account(8, 20);
			await account(9, 21);

			const [paid, free] = sent
				.filter((call) => call.method === "sendMessage")
				.map((call) => call.payload);
			expect(paid).toMatchObject({
				parse_mode: "HTML",
				text: "Plan: Pay as you go\n💰 Balance: 5,000 credits\n🤖 Model: Claude Sonnet 5.5\n\nTop up: /buy",
			});
			expect(free).toMatchObject({ parse_mode: "HTML" });
			expect(free?.text).toMatch(
				/^Plan: Free\n📊 Free requests left this week: 2 of 2\nResets in .+\n💰 Balance: 0 credits\n🤖 Model: Claude Haiku 5\.5\n\nWant Claude Sonnet 5\.5\? Top up: \/buy$/,
			);
			await moduleRef.close();
		});

		it("lets only one of several simultaneous messages spend a tiny balance, so the shortfall is one answer, not one per message", async () => {
			const { moduleRef, complete, dataSource, say } = await open();
			await seedBalance(dataSource, 8, 100);

			await Promise.all(["a", "b", "c", "d", "e"].map((text) => say(8, text)));

			const tiers = complete.mock.calls.map(([request]) => request.tier);
			expect(tiers.filter((tier) => tier === "paid")).toHaveLength(1);
			expect(tiers.filter((tier) => tier === "free")).toHaveLength(2);
			const rows = await usageRows(dataSource);
			expect(
				rows
					.filter((row) => row.tier === "paid")
					.map(({ cost_credits, charged_credits }) => [
						cost_credits,
						charged_credits,
					]),
			).toEqual([["7000", "100"]]);
			expect((await balances(dataSource))[0]?.credits).toBe(0n);
			await moduleRef.close();
		});

		it("treats an owner like any user when owners are not unlimited", async () => {
			const { moduleRef, complete, say } = await open({
				ownersUnlimited: false,
			});

			await say(1, "one");
			await say(1, "two");
			await say(1, "three");

			expect(complete.mock.calls.map(([request]) => request.tier)).toEqual([
				"free",
				"free",
			]);
			await moduleRef.close();
		});

		it("never limits an owner", async () => {
			const { moduleRef, complete, say } = await open();
			await say(1, "one");
			await say(1, "two");

			await say(1, "three");

			expect(complete).toHaveBeenCalledTimes(3);
			await moduleRef.close();
		});

		it("sells credits end to end: top-up menu, pack button, invoice, pre-checkout, one grant even if Telegram repeats the payment", async () => {
			const { moduleRef, dataSource, lastText, sent, update } = await open();
			const payment = {
				update_id: 9,
				message: {
					message_id: 5,
					date: 0,
					chat: { id: 4, type: "private" as const, first_name: "U" },
					from: { id: 4, is_bot: false, first_name: "U" },
					successful_payment: {
						currency: "XTR",
						total_amount: 100,
						invoice_payload: "pack:1000000",
						telegram_payment_charge_id: "charge-e2e",
						provider_payment_charge_id: "",
					},
				},
			};

			await update({
				update_id: 7,
				message: {
					message_id: 4,
					date: 0,
					chat: { id: 4, type: "private", first_name: "U" },
					from: { id: 4, is_bot: false, first_name: "U" },
					text: "/buy",
					entities: [{ type: "bot_command", offset: 0, length: 4 }],
				},
			});
			await update({
				update_id: 14,
				callback_query: {
					id: "cb",
					from: { id: 4, is_bot: false, first_name: "U" },
					chat_instance: "instance",
					data: "topup:1000000",
					message: {
						message_id: 5,
						date: 0,
						chat: { id: 4, type: "private", first_name: "U" },
					},
				},
			});
			await update({
				update_id: 8,
				pre_checkout_query: {
					id: "q",
					from: { id: 4, is_bot: false, first_name: "U" },
					currency: "XTR",
					total_amount: 100,
					invoice_payload: "pack:1000000",
				},
			});
			await update(payment);
			await update(payment);

			expect(
				sent.find((call) => call.method === "sendMessage")?.payload.text,
			).toBe("Choose a top-up:");
			expect(
				sent.find((call) => call.method === "sendInvoice")?.payload,
			).toMatchObject({
				payload: "pack:1000000",
				prices: [{ label: "1,000,000 credits", amount: 100 }],
			});
			expect(
				sent.find((call) => call.method === "answerPreCheckoutQuery")?.payload,
			).toMatchObject({ ok: true });
			expect(lastText()).toBe(ALREADY_CREDITED_MESSAGE);
			expect(await balances(dataSource)).toEqual([
				{ userId: 4, credits: 1_000_000n },
			]);
			await moduleRef.close();
		});

		it("stops answering a user who exceeds the Redis-backed rate limit", async () => {
			const { moduleRef, complete, say } = await open({
				rateLimit: { limit: 1, windowMs: 60_000 },
			});

			await say(1, "one");
			await say(1, "two");

			expect(complete).toHaveBeenCalledOnce();
			await moduleRef.close();
		});
	});

	it("logs Redis client errors instead of crashing", async () => {
		const error = vi.spyOn(Logger.prototype, "error").mockReturnValue();
		vi.spyOn(Bot.prototype, "start").mockReturnValue(new Promise(() => {}));
		vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		const app = await compile();
		await app.init();

		app.get(REDIS_CLIENT).emit("error", new Error("connection lost"));

		expect(error).toHaveBeenCalledWith("Redis client error", {
			error: "connection lost",
		});
		await app.close();
	});

	it("closes the database and Redis connections on shutdown", async () => {
		vi.spyOn(Bot.prototype, "start").mockReturnValue(new Promise(() => {}));
		vi.spyOn(Bot.prototype, "stop").mockResolvedValue();
		const app = await compile();
		await app.init();
		const dataSource = app.get<DataSource>(DATA_SOURCE);
		const redis = app.get(REDIS_CLIENT);

		await app.close();

		expect(dataSource.isInitialized).toBe(false);
		expect(redis.isOpen).toBe(false);
	});
});
