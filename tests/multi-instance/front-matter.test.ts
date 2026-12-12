import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The front-matter schema cache across instances: a meeting type's field changed on one instance changes
 * the schema check of a protocol's front matter on the other at once, through the bus's cache
 * invalidation. The time to live of the cache is not waited for.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

const SHORT = "Board";
const ROOM = [
	{ key: "room", kind: "text", required: true, label: { en: "Room" } },
];
/** A protocol whose front matter has its date but no room. */
const TEXT = "---\ndate: 2027-03-01\n---\n\n## Agenda\n";

async function call<T>(url: string, query: string): Promise<T> {
	const response = await fetch(`${url}/test/front-matter?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

async function lint(url: string): Promise<string[]> {
	const { ruleIds } = await call<{ ruleIds: string[] }>(
		url,
		`op=lint&short=${SHORT}&text=${encodeURIComponent(TEXT)}`,
	);
	return ruleIds;
}

it("applies a changed meeting type field on the other instance at once", async () => {
	await call(a!.url, `op=create&short=${SHORT}`);
	await call(
		a!.url,
		`op=fields&short=${SHORT}&fields=${encodeURIComponent(JSON.stringify(ROOM))}`,
	);
	// Instance B compiles the schema now, which fills its cache: the room is missing.
	expect(await lint(b!.url)).toContain("core/schema-invalid");

	await call(
		a!.url,
		`op=fields&short=${SHORT}&fields=${encodeURIComponent("[]")}`,
	);
	// No waiting for the time to live: the bus drops B's entry as soon as A commits. The poll only allows
	// for delivery, and stops well before the time to live.
	const deadline = performance.now() + 2_000;
	let ruleIds = await lint(b!.url);
	while (ruleIds.includes("core/schema-invalid")) {
		if (performance.now() > deadline) {
			throw new Error("B still checks the room that A removed");
		}
		await new Promise((resolve) => setTimeout(resolve, 50));
		ruleIds = await lint(b!.url);
	}
	expect(ruleIds).not.toContain("core/schema-invalid");
});
