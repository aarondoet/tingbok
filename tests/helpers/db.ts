import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterAll } from "vitest";
import {
	type Config,
	resolveConfig,
	validateEnv,
} from "../../src/lib/server/config.ts";
import { pluginEnvSchemas } from "../../src/lib/plugin-runtime/env-schemas.ts";
import type { TestDatabase } from "./postgres.ts";

/**
 * The app's configuration for a scratch database from `useTestDatabase()`, with extra variables
 * (for example `DB_MIGRATE_USER`) on top.
 */
export function configFor(
	database: TestDatabase,
	extra: Record<string, string> = {},
): Config {
	return resolveConfig(
		validateEnv({
			PUBLIC_URL: "http://localhost:4173",
			SETTINGS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
			OIDC_ISSUER: "http://localhost:4010",
			OIDC_CLIENT_ID: "tingbok-dev",
			OIDC_CLIENT_SECRET: "tingbok-dev-secret",
			OIDC_ADMIN_GROUP: "admin",
			// A directory of its own for stored files, so tests never share objects.
			STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), "tingbok-storage-")),
			...database.env,
			...extra,
		}),
		{
			timezone: () => ({ zone: "UTC", source: "system" }),
			readFile: () => undefined,
			pluginSchemas: pluginEnvSchemas(),
		},
	);
}

export type TestRole = {
	name: string;
	password: string;
	/** A postgres.js client logged in as the role, on the scratch database. */
	sql: Sql;
};

/**
 * Creates a login role (cluster-wide, so the test server's user needs CREATEROLE) and removes it,
 * with everything granted to it, after the file's tests.
 */
export async function useTestRole(database: TestDatabase): Promise<TestRole> {
	const name = `tingbok_role_${randomBytes(6).toString("hex")}`;
	const password = randomBytes(12).toString("hex");
	// raw-sql: CREATE ROLE is DDL; the name is generated above, the password is hex.
	await database.sql.unsafe(
		`CREATE ROLE "${name}" LOGIN PASSWORD '${password}'`,
	);
	const sql = postgres({
		host: database.env.DB_HOST,
		port: Number(database.env.DB_PORT),
		database: database.env.DB_NAME,
		user: name,
		password,
		ssl: database.env.DB_SSL === "off" ? false : "require",
		max: 1,
		onnotice: () => {},
	});
	afterAll(async () => {
		await sql.end();
		// raw-sql: DDL; revokes the role's privileges in the scratch database, then removes it.
		await database.sql.unsafe(`DROP OWNED BY "${name}"; DROP ROLE "${name}"`);
	});
	return { name, password, sql };
}
