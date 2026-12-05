import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";

const database = await useTestDatabase();
const PUBLIC_URL = "http://localhost:4173";
const storageDir = mkdtempSync(join(tmpdir(), "tingbok-jobs-storage-"));
afterAll(() => rmSync(storageDir, { recursive: true, force: true }));

const shared = {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	STORAGE_LOCAL_DIR: storageDir,
};

const instances = await startInstances(2, database, shared);

/** A child process of the built server with its own log lines, started outside the harness. */
function spawnInstance(env: Record<string, string>): {
	child: ChildProcess;
	output: () => string;
	exited: Promise<number | null>;
} {
	const child = spawn(process.execPath, ["build/server.js"], {
		stdio: ["ignore", "pipe", "inherit"],
		env: {
			...process.env,
			NODE_ENV: "production",
			LOG_LEVEL: "info",
			SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
			...database.env,
			...shared,
			...env,
		},
	});
	let text = "";
	child.stdout!.on("data", (chunk: Buffer) => {
		text += chunk.toString();
	});
	const exited = new Promise<number | null>((resolve) =>
		child.once("exit", (code) => resolve(code)),
	);
	return { child, output: () => text, exited };
}

/** Waits until the instance has logged `message`, or fails after `timeout` milliseconds. */
async function logged(
	instance: { output: () => string; exited: Promise<number | null> },
	message: string,
	timeout = 60_000,
): Promise<void> {
	const deadline = performance.now() + timeout;
	while (!instance.output().includes(message)) {
		if (performance.now() > deadline) {
			throw new Error(`The instance did not log "${message}"`);
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

/** A free port on the loopback interface. */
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

const spawned: ChildProcess[] = [];
afterAll(() => {
	for (const child of spawned) child.kill("SIGKILL");
});

it("reports the job queue of every instance as ready on /readyz", async () => {
	for (const instance of instances as Instance[]) {
		const readiness = await (await fetch(`${instance.url}/readyz`)).json();
		expect(readiness.checks.jobs).toMatchObject({ status: "ok", dead: 0 });
	}
});

it("drains on SIGTERM: stops the job queue, closes the pool and exits with code 0", async () => {
	const instance = spawnInstance({
		PORT: String(await freePort()),
		HOST: "127.0.0.1",
	});
	spawned.push(instance.child);
	await logged(instance, "Instance started");
	instance.child.kill("SIGTERM");
	expect(await instance.exited).toBe(0);
	expect(instance.output()).toContain("Drained the job queue");
	expect(instance.output()).toContain("Drained the database pool");
});

it("runs jobs without listening on a worker-only instance", async () => {
	const port = await freePort();
	const instance = spawnInstance({
		WORKER_ONLY: "1",
		PORT: String(port),
		HOST: "127.0.0.1",
	});
	spawned.push(instance.child);
	await logged(instance, "Instance started");
	await expect(fetch(`http://127.0.0.1:${port}/readyz`)).rejects.toThrow();
	instance.child.kill("SIGTERM");
	expect(await instance.exited).toBe(0);
});
