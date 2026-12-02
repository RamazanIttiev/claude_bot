import { describe, expect, it, vi } from "vitest";
import { registerMenu } from "../../src/bot/menu.js";

const setup = ({
	commandsError,
	menuButtonError,
}: {
	readonly commandsError?: Error;
	readonly menuButtonError?: Error;
} = {}) => {
	const api = {
		setMyCommands: vi.fn(async (_commands: readonly unknown[]) => {
			if (commandsError) throw commandsError;
			return true as const;
		}),
		setChatMenuButton: vi.fn(async (_options: unknown) => {
			if (menuButtonError) throw menuButtonError;
			return true as const;
		}),
	};
	const logger = { error: vi.fn() };
	return { api, logger };
};

describe("registerMenu", () => {
	it("publishes the command list without /paysupport and shows it from the menu button", async () => {
		const { api, logger } = setup();

		await registerMenu({ api, logger });

		expect(api.setMyCommands).toHaveBeenCalledExactlyOnceWith([
			{ command: "start", description: "Show this message" },
			{ command: "buy", description: "Top up credits with Telegram Stars" },
			{ command: "account", description: "Show your plan and balance" },
			{ command: "clear", description: "Forget the conversation so far" },
			{ command: "terms", description: "How it works" },
		]);
		expect(api.setChatMenuButton).toHaveBeenCalledExactlyOnceWith({
			menu_button: { type: "commands" },
		});
		expect(logger.error).not.toHaveBeenCalled();
	});

	it("logs a failure to publish the commands and does not throw", async () => {
		const { api, logger } = setup({ commandsError: new Error("401") });

		await expect(registerMenu({ api, logger })).resolves.toBeUndefined();

		expect(logger.error).toHaveBeenCalledExactlyOnceWith(
			"Registering the command menu failed",
			{ error: expect.stringContaining("401") },
		);
		expect(api.setChatMenuButton).not.toHaveBeenCalled();
	});

	it("logs a failure to set the menu button and does not throw", async () => {
		const { api, logger } = setup({ menuButtonError: new Error("429") });

		await expect(registerMenu({ api, logger })).resolves.toBeUndefined();

		expect(logger.error).toHaveBeenCalledExactlyOnceWith(
			"Registering the command menu failed",
			{ error: expect.stringContaining("429") },
		);
	});
});
