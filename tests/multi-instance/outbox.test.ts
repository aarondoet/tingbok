import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The outbox on two instances: events emitted through one instance are
 * delivered to the handlers exactly once across both, an event of a rolled-back transaction never,
 * and every delivery ends up recorded as delivered in the shared database.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

async function call(url: string, query: string): Promise<{ ids: string[] }> {
	const response = await fetch(`${url}/test/outbox?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as { ids: string[] };
}

async function until(check: () => Promise<boolean>, timeout = 30_000) {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline) throw new Error("Timed out");
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

it("delivers each event once across two instances and never a rolled-back one", async () => {
	await call(a!.url, "op=register");
	await call(b!.url, "op=register");

	const rolledBack = (await call(a!.url, "op=rollback")).ids[0]!;
	const emitted = [
		...(await call(a!.url, "op=emit&n=6")).ids,
		...(await call(b!.url, "op=emit&n=6")).ids,
	];
	expect(emitted).toHaveLength(12);

	const handledByBoth = async () => [
		...(await call(a!.url, "op=handled")).ids,
		...(await call(b!.url, "op=handled")).ids,
	];
	await until(async () => (await handledByBoth()).length >= emitted.length);
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 1500));

	const handled = await handledByBoth();
	expect(handled.toSorted()).toEqual(emitted.toSorted());
	expect(handled).not.toContain(rolledBack);

	const [rolledBackRows] = await database.sql`
		SELECT count(*)::int AS n FROM event_outbox WHERE id = ${rolledBack}`;
	expect(rolledBackRows!.n).toBe(0);
	const states = await database.sql`
		SELECT d.state, count(*)::int AS n FROM outbox_delivery d
		JOIN event_outbox e ON e.id = d.event_id
		WHERE e.name = 'test:outbox.ping' GROUP BY d.state`;
	expect(states.map((row) => [row.state, row.n])).toEqual([["delivered", 12]]);
});
