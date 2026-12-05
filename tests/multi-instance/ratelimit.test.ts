import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The core rate limiter on two instances (SPEC §10.2, S2): every request counts against one
 * PostgreSQL row, whichever instance serves it, so the limit of 4 holds across both.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

type Decision = { allowed: boolean; count: number; marker: string };

async function count(url: string, key: string): Promise<Decision> {
	const response = await fetch(`${url}/test/ratelimit?key=${key}`);
	expect(response.status).toBe(200);
	return (await response.json()) as Decision;
}

it("holds a limit across two instances that share one database", async () => {
	// Fresh key per run, so reruns against the same database start at zero.
	const key = randomUUID();
	// Alternate the instances: 6 requests against a limit of 4, two of them rejected.
	const decisions: Decision[] = [];
	for (let i = 0; i < 6; i++) {
		decisions.push(await count(i % 2 === 0 ? a!.url : b!.url, key));
	}
	expect(decisions.map((d) => d.count)).toEqual([1, 2, 3, 4, 5, 6]);
	expect(decisions.map((d) => d.allowed)).toEqual([
		true,
		true,
		true,
		true,
		false,
		false,
	]);
	expect(decisions[0]!.marker).toBe("tingbok-test-route");
});

it("keeps the counts of different keys apart", async () => {
	const other = await count(b!.url, randomUUID());
	expect(other).toMatchObject({ allowed: true, count: 1 });
});
