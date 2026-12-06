import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The bus on two instances (SPEC §10.2): a cache entry on one instance is dropped by a write on the
 * other, a message of a rolled-back transaction reaches nobody, and `/readyz` reports the bus.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
});

type Read = { value: string; loads: number; marker: string };

async function call<T>(url: string, query: Record<string, string>): Promise<T> {
	const response = await fetch(`${url}/test/bus?${new URLSearchParams(query)}`);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

const read = (url: string) => call<Read>(url, { op: "read" });
const write = (url: string, value: string) => call(url, { op: "write", value });

async function until<T>(
	check: () => Promise<T | undefined>,
	timeout = 15_000,
): Promise<T> {
	const deadline = performance.now() + timeout;
	for (;;) {
		const result = await check();
		if (result !== undefined) return result;
		if (performance.now() > deadline) throw new Error("Not in time");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

it("drops a cached value on every instance when one of them writes", async () => {
	await write(a!.url, "first");
	// Both instances load the value and cache it for ten minutes.
	expect(await read(a!.url)).toMatchObject({ value: "first", loads: 1 });
	expect(await read(b!.url)).toMatchObject({ value: "first", loads: 1 });
	expect(await read(b!.url)).toMatchObject({ value: "first", loads: 1 });

	await write(a!.url, "second");
	const seenByB = await until(async () => {
		const result = await read(b!.url);
		return result.value === "second" ? result : undefined;
	});
	expect(seenByB.loads).toBe(2);
	// The writer's own cache drops through the same message.
	const seenByA = await until(async () => {
		const result = await read(a!.url);
		return result.value === "second" ? result : undefined;
	});
	expect(seenByA.loads).toBe(2);
});

it("delivers no message of a rolled-back transaction", async () => {
	await write(a!.url, "kept");
	await until(async () => {
		const result = await read(b!.url);
		return result.value === "kept" ? result : undefined;
	});
	const loadsBefore = (await read(b!.url)).loads;
	await call(a!.url, { op: "rollback", value: "never" });
	// Prove delivery works and give a wrongly delivered message time to arrive.
	const marker = randomUUID();
	await call(a!.url, { op: "send", payload: marker });
	await until(async () => {
		const { heard } = await call<{ heard: { payload: string }[] }>(b!.url, {
			op: "received",
		});
		return heard.some((m) => m.payload === marker) ? true : undefined;
	});
	await new Promise((resolve) => setTimeout(resolve, 500));
	const after = await read(b!.url);
	expect(after).toMatchObject({ value: "kept", loads: loadsBefore });
});

it("tells the receiver which instance sent a message", async () => {
	const marker = randomUUID();
	await call(a!.url, { op: "send", payload: marker });
	const heardByA = await until(async () => {
		const { heard } = await call<{
			heard: { payload: string; own: boolean }[];
		}>(a!.url, { op: "received" });
		return heard.find((m) => m.payload === marker);
	});
	const heardByB = await until(async () => {
		const { heard } = await call<{
			heard: { payload: string; own: boolean }[];
		}>(b!.url, { op: "received" });
		return heard.find((m) => m.payload === marker);
	});
	expect(heardByA.own).toBe(true);
	expect(heardByB.own).toBe(false);
});

it("reports a connected bus in /readyz and /metrics-relevant health", async () => {
	for (const instance of [a!, b!]) {
		const ready = await until(async () => {
			const response = await fetch(`${instance.url}/readyz`);
			const body = (await response.json()) as {
				status: string;
				checks: {
					bus: { status: string; heartbeatRoundTripMs: number | null };
				};
			};
			return body.checks.bus.heartbeatRoundTripMs === null ? undefined : body;
		});
		expect(ready.status).toBe("ready");
		expect(ready.checks.bus.status).toBe("ok");
	}
});
