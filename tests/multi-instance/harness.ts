/**
 * The multi-instance harness, minimal for now: starts several processes of the built server
 * (`build/server.js`, from `npm run build`) on one database, as a deployment behind a load
 * balancer would run them. Every instance gets the same configuration, including `PUBLIC_URL`, so
 * each one believes it is served at that address, as behind a proxy; tests send requests to each
 * instance's own port, or through `startProxy`, a round-robin proxy over all of them. `kill` and
 * `restart` take an instance down hard (SIGKILL by default) and bring it back on its old port.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import type { TestDatabase } from "../helpers/postgres.ts";

export type Instance = {
	/** The instance's own address, e.g. `http://127.0.0.1:41234`. */
	url: string;
	/** The current process; `restart` replaces it. */
	process: ChildProcess;
	/** What `restart` starts again. */
	spawn: () => ChildProcess;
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
		const start = () =>
			spawn(process.execPath, [SERVER], {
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
		instances.push({
			url: `http://127.0.0.1:${port}`,
			process: start(),
			spawn: start,
		});
	}
	await Promise.all(
		instances.map(({ url, process }) =>
			waitUntilReady(`${url}/readyz`, process),
		),
	);
	return instances;
}

/**
 * Tells the instances about a meeting type that a test inserted with SQL. The app announces every type it
 * writes; an instance that cached the access lists before the insert would refuse access to the type.
 */
export async function announceMeetingType(
	instances: readonly Instance[],
	typeId: string,
): Promise<void> {
	for (const { url } of instances) {
		const response = await fetch(
			`${url}/test/access?${new URLSearchParams({ type: typeId, level: "public" })}`,
		);
		if (!response.ok) {
			throw new Error(`The meeting type was not announced: ${response.status}`);
		}
	}
}

/**
 * Ends an instance without a graceful shutdown (SIGKILL), as a crashed machine would, and waits
 * until its process is gone. Pass `SIGTERM` for the graceful drain.
 */
export async function kill(
	instance: Instance,
	signal: NodeJS.Signals = "SIGKILL",
): Promise<void> {
	const child = instance.process;
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise((resolve) => child.once("exit", resolve));
	child.kill(signal);
	await exited;
}

/** Starts a killed instance again on its old port and waits until it is ready. */
export async function restart(instance: Instance): Promise<void> {
	if (
		instance.process.exitCode === null &&
		instance.process.signalCode === null
	) {
		throw new Error("The instance is still running: kill it first");
	}
	instance.process = instance.spawn();
	await waitUntilReady(`${instance.url}/readyz`, instance.process);
}

export type Proxy = {
	/** The proxy's address; requests to it rotate over the running instances. */
	url: string;
	/** Which instance (index) answered each request so far, in order. */
	served: number[];
	close(): Promise<void>;
};

/**
 * A round-robin HTTP proxy over `instances`, like a plain load balancer without sticky sessions.
 * An instance that refuses the connection (killed) is skipped and the request goes to the next one.
 * Each response carries `x-instance: <index>`. Closed after the file's tests.
 */
export async function startProxy(instances: Instance[]): Promise<Proxy> {
	let next = 0;
	const served: number[] = [];
	const server = createHttpServer((incoming, outgoing) => {
		const chunks: Buffer[] = [];
		incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
		incoming.on("end", () => {
			const body = Buffer.concat(chunks);
			const attempt = (tried: number) => {
				if (tried >= instances.length) {
					outgoing.writeHead(502).end("No instance answered");
					return;
				}
				const index = next++ % instances.length;
				const target = new URL(instances[index]!.url);
				const upstream = request(
					{
						host: target.hostname,
						port: target.port,
						method: incoming.method,
						path: incoming.url,
						headers: incoming.headers,
					},
					(response) => {
						served.push(index);
						outgoing.writeHead(response.statusCode ?? 502, {
							...response.headers,
							"x-instance": String(index),
						});
						response.pipe(outgoing);
					},
				);
				upstream.on("error", () => attempt(tried + 1));
				upstream.end(body);
			};
			attempt(0);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	const close = () =>
		new Promise<void>((resolve) => {
			server.closeAllConnections();
			server.close(() => resolve());
		});
	afterAll(close);
	return { url: `http://127.0.0.1:${port}`, served, close };
}

/** Polls `check` until it returns true; fails after `timeout` milliseconds. Never a fixed sleep. */
export async function until(
	check: () => boolean | Promise<boolean>,
	timeout = 30_000,
): Promise<void> {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline) throw new Error("Timed out");
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

async function stop(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return;
	const exited = new Promise((resolve) => child.once("exit", resolve));
	child.kill("SIGTERM");
	await exited;
}
