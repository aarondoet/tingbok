/**
 * Starts the development server (`vite dev`) for the dev hot-reload end-to-end test, with a database of
 * its own (see `database.ts`). The test writes the git-ignored `plugins.local.ts` before it starts this
 * and removes it after; the development server reads it when it starts.
 * Playwright's test starts this and stops it with SIGTERM; the database goes with it.
 * Usage: PORT=4600 node tests/e2e/dev-server.ts
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appEnv } from "../../playwright.config.ts";
import { startDatabase } from "./database.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const vite = fileURLToPath(
	new URL("../../node_modules/vite/bin/vite.js", import.meta.url),
);
const port = Number(process.env.PORT ?? "4600");

const database = await startDatabase();
const { server } = database;

const app = spawn(
	process.execPath,
	[vite, "dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
	{
		cwd: repo,
		stdio: "inherit",
		env: {
			...process.env,
			...appEnv(port),
			DB_HOST: server.host,
			DB_PORT: String(server.port),
			DB_NAME: server.database,
			DB_USER: server.user,
			DB_PASSWORD: server.password,
			DB_SSL: server.ssl ? "no-verify" : "off",
		},
	},
);

let stopping = false;
async function stop(code: number): Promise<void> {
	if (stopping) return;
	stopping = true;
	if (app.exitCode === null) {
		const exited = new Promise((done) => app.once("exit", done));
		app.kill("SIGTERM");
		await exited;
	}
	await database.drop();
	process.exit(code);
}

app.once("exit", (code) => void stop(code ?? 1));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, () => void stop(0));
}
