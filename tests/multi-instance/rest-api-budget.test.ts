import { expect, it } from "vitest";
import { ANONYMOUS_REQUESTS_PER_MINUTE } from "../../src/lib/server/api/router.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The budget of anonymous visitors of the REST API on two instances that share one database: the budget
 * is counted in PostgreSQL, so requests alternating between the instances share one limit. It has a file
 * of its own, so no other request of this file uses the same address and database.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

it("shares a visitor's budget across both instances", async () => {
	const statuses: number[] = [];
	let last: Response | undefined;
	for (let i = 0; i <= ANONYMOUS_REQUESTS_PER_MINUTE; i++) {
		const url = i % 2 === 0 ? a!.url : b!.url;
		last = await fetch(`${url}/api/v1/meeting-types`);
		statuses.push(last.status);
	}
	expect(statuses.slice(0, -1)).toEqual(
		Array(ANONYMOUS_REQUESTS_PER_MINUTE).fill(200),
	);
	expect(statuses.at(-1)).toBe(429);
	expect(Number(last!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
});
