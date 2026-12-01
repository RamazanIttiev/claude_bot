const DEFAULT_URL = "postgres://bot:bot@localhost:5433/bot_test";
const TEST_SUFFIX = "_test";

const databaseName = (url: string): string => {
	try {
		return new URL(url).pathname.slice(1);
	} catch {
		return "";
	}
};

export const testDatabaseUrl = (
	env: Readonly<Record<string, string | undefined>> = process.env,
): string => {
	const url = env.TEST_DATABASE_URL ?? DEFAULT_URL;
	if (!databaseName(url).endsWith(TEST_SUFFIX))
		throw new Error(
			`TEST_DATABASE_URL must end in ${TEST_SUFFIX}: tests clear tables and must never touch the app database`,
		);
	return url;
};
