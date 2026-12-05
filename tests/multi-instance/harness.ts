/**
 * The multi-instance harness, minimal for now: starts several processes of the built server
 * (`build/server.js`, from `npm run build`) on one database, as a deployment behind a load
 * balancer would run them. Every instance gets the same configuration, including `PUBLIC_URL`, so
 * each one believes it is served at that address, as behind a proxy; tests send requests to each
 * instance's own port. A round-robin proxy and kill/restart helpers come later.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import type { TestDatabase } from "../helpers/postgres.ts";

export type Instance = {
	/** The instance's own address, e.g. `http://127.0.0.1:41234`. */
	url: string;
	process: ChildProcess;
};

const SERVER = "build/server.js";

/** A free TCP port on the loopback interface. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

/** Polls `url` until it answers 200, or fails after `timeout` milliseconds. */
async function waitUntilReady(
	url: string,
	child: ChildProcess,
	timeout = 60_000,
): Promise<void> {
	const deadline = performance.now() + timeout;
	while (performance.now() < deadline) {
		if (child.exitCode !== null) {
			throw new Error(`The instance exited with code ${child.exitCode}`);
		}
		try {
			if ((await fetch(url)).ok) return;
		} catch {
			// Not listening yet.
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`The instance did not become ready: ${url}`);
}

/**
 * Starts `count` instances on `database` with `env` on top of the shared defaults, waits until each
 * is ready (`/readyz`), and stops them after the file's tests. They migrate the database at
 * startup, taking turns under the migration lock. Call it at the top level of a test file (as
 * `useTestDatabase()`), where it can register its `afterAll`.
 */
export async function startInstances(
	count: number,
	database: TestDatabase,
	env: Record<string, string>,
): Promise<Instance[]> {
	if (!existsSync(SERVER)) {
		throw new Error(
			`${SERVER} is missing: build the app first (npm run test:multi-instance does)`,
		);
	}
	const instances: Instance[] = [];
	// One local storage directory for all instances, as a shared volume would be.
	const storageDir = mkdtempSync(join(tmpdir(), "tingbok-storage-"));
	afterAll(async () => {
		await Promise.all(instances.map(({ process }) => stop(process)));
		rmSync(storageDir, { recursive: true, force: true });
	});
	for (let i = 0; i < count; i++) {
		const port = await freePort();
		const child = spawn(process.execPath, [SERVER], {
			stdio: ["ignore", "ignore", "inherit"],
			env: {
				...process.env,
				NODE_ENV: "production",
				LOG_LEVEL: "warn",
				SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
				STORAGE_LOCAL_DIR: storageDir,
				...database.env,
				...env,
				PORT: String(port),
				HOST: "127.0.0.1",
			},
		});
		instances.push({ url: `http://127.0.0.1:${port}`, process: child });
	}
	await Promise.all(
		instances.map(({ url, process }) =>
			waitUntilReady(`${url}/readyz`, process),
		),
	);
	return instances;
}

async function stop(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise((resolve) => child.once("exit", resolve));
	child.kill("SIGTERM");
	await exited;
}
