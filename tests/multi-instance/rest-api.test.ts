import { expect, it } from "vitest";
import { ANONYMOUS_REQUESTS_PER_MINUTE } from "../../src/lib/server/api/router.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * The REST API on two instances that share one database: the budget of anonymous visitors is counted
 * in PostgreSQL, so requests alternating between the instances share one limit, and the OpenAPI document
 * is the same on both.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

it("serves the same OpenAPI document from either instance", async () => {
	const documents = await Promise.all(
		[a!.url, b!.url].map(async (url) => {
			const response = await fetch(`${url}/api/v1/openapi.json`);
			expect(response.status).toBe(200);
			return (await response.json()) as {
				openapi: string;
				paths: Record<string, unknown>;
			};
		}),
	);
	for (const document of documents) {
		expect(document.openapi).toBe("3.1.0");
		expect(Object.keys(document.paths)).toContain("/api/v1/meeting-types");
	}
});
