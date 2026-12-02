import type { BotCommand, MenuButton } from "grammy/types";
import { messages } from "../messages/catalog.js";
import type { BotLogger } from "./create-bot.js";
import { describeError } from "./describe-error.js";

type MenuApi = {
	setMyCommands(commands: readonly BotCommand[]): Promise<unknown>;
	setChatMenuButton(options: { menu_button: MenuButton }): Promise<unknown>;
};

export const registerMenu = async ({
	api,
	logger,
}: {
	readonly api: MenuApi;
	readonly logger: BotLogger;
}): Promise<void> => {
	try {
		await api.setMyCommands(
			messages.commands.map(({ command, description }) => ({
				command,
				description,
			})),
		);
		await api.setChatMenuButton({ menu_button: { type: "commands" } });
	} catch (error) {
		logger.error("Registering the command menu failed", {
			error: describeError(error),
		});
	}
};
