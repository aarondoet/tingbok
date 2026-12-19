/**
 * Starts the production build (`build/server.js`) for the end-to-end tests with a database of its
 * own, like the Vitest fixture does for integration tests: with `DB_NAME` set (CI's service
 * container, or a local server whose user may create databases), a fresh scratch database on that
 * server; otherwise a Testcontainers `postgres:19`. The app migrates it at startup.
 * Playwright starts this as its web server and stops it with SIGTERM; the database goes with it.
 * Usage: node tests/e2e/server.ts
 */
import { spawn } from "node:child_process";
import { startDatabase } from "./database.ts";
import { E2E_METRICS_TOKEN } from "./metrics-token.ts";

const database = await startDatabase();
const { server } = database;

/*
 * Two instances on the database: the port of the end-to-end tests and the next one. The co-editing
 * tests open one browser on each, so the collaboration crosses instances (SECOND_BASE_URL in
 * tests/e2e/source-editor.test.ts).
 */
const port = Number(process.env.PORT ?? "4173");
const apps = [port, port + 1].map((instancePort) =>
	spawn(process.execPath, ["build/server.js"], {
		stdio: "inherit",
		env: {
			...process.env,
			PORT: String(instancePort),
			PUBLIC_URL: `http://127.0.0.1:${instancePort}`,
			DB_HOST: server.host,
			DB_PORT: String(server.port),
			DB_NAME: server.database,
			DB_USER: server.user,
			DB_PASSWORD: server.password,
			DB_SSL: server.ssl ? "no-verify" : "off",
			METRICS_TOKEN: E2E_METRICS_TOKEN,
		},
	}),
);

let stopping = false;
async function stop(code: number): Promise<void> {
	if (stopping) return;
	stopping = true;
	const exits = apps
		.filter((app) => app.exitCode === null)
		.map((app) => {
			const exited = new Promise((done) => app.once("exit", done));
			app.kill("SIGTERM");
			return exited;
		});
	await Promise.all(exits);
	await database.drop();
	process.exit(code);
}

for (const app of apps) {
	app.once("exit", (code) => void stop(code ?? 1));
}
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, () => void stop(0));
}
