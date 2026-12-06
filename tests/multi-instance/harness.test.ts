import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { kill, restart, startInstances, startProxy, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The harness itself: the round-robin proxy spreads requests over the instances like a load
 * balancer without sticky sessions, skips an instance that was killed, and a restarted instance
 * takes part again on its old address.
 */
const database = await useTestDatabase();
const instances = await startInstances(3, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});
const proxy = await startProxy(instances);

async function indexes(count: number): Promise<number[]> {
	const seen: number[] = [];
	for (let i = 0; i < count; i++) {
		const response = await fetch(`${proxy.url}/healthz`);
		expect(response.status).toBe(200);
		seen.push(Number(response.headers.get("x-instance")));
	}
	return seen;
}

it("rotates requests over every instance", async () => {
	expect(await indexes(6)).toEqual([0, 1, 2, 0, 1, 2]);
});

it("skips a killed instance and takes a restarted one back", async () => {
	await kill(instances[1]!);
	await expect(fetch(`${instances[1]!.url}/healthz`)).rejects.toThrow();
	const seen = await indexes(6);
	expect(new Set(seen)).toEqual(new Set([0, 2]));

	await restart(instances[1]!);
	await until(async () => (await indexes(3)).includes(1));
	expect((await fetch(`${instances[1]!.url}/readyz`)).status).toBe(200);
});

it("refuses to restart a running instance", async () => {
	await expect(restart(instances[0]!)).rejects.toThrow("still running");
});

it("answers 502 when no instance is left", async () => {
	for (const instance of instances) await kill(instance);
	expect((await fetch(`${proxy.url}/healthz`)).status).toBe(502);
	for (const instance of instances) await restart(instance);
});
