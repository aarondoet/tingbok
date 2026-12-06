import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";
import { readdirSync } from "node:fs";

/*
 * Migrations on an empty database with several instances starting at once: they take turns under
 * the migration lock, every migration is applied exactly once and every instance becomes ready.
 */
const database = await useTestDatabase();
const instances = await startInstances(3, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

it("applies each migration once when instances start together", async () => {
	for (const instance of instances) {
		expect((await fetch(`${instance.url}/readyz`)).status).toBe(200);
	}
	const applied = await database.sql`
		SELECT hash, count(*)::int AS n FROM drizzle.__drizzle_migrations GROUP BY hash`;
	const files = readdirSync("drizzle", { withFileTypes: true }).filter(
		(entry) => entry.isDirectory(),
	);
	expect(applied).toHaveLength(files.length);
	expect(applied.every((row) => row.n === 1)).toBe(true);
});
