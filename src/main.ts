import { bootstrap } from "./bootstrap.js";

try {
	await bootstrap();
} catch (error) {
	process.stderr.write(
		`${JSON.stringify({ level: "fatal", message: error instanceof Error ? error.message : String(error) })}\n`,
	);
	process.exit(1);
}
