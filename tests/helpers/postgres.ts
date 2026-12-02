import { randomBytes } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { afterAll, inject } from "vitest";
import type { PostgresServer } from "./postgres-server.ts";

export type TestDatabase = {
	/** Connection settings of the scratch database, in the shape of the app's `DB_*` variables. */
	env: Record<
		"DB_HOST" | "DB_PORT" | "DB_NAME" | "DB_USER" | "DB_PASSWORD" | "DB_SSL",
		string
	>;
	/** A postgres.js client connected to the scratch database (UTC session time zone, like the app). */
	sql: Sql;
};

function connect(server: PostgresServer, database: string): Sql {
	return postgres({
		host: server.host,
		port: server.port,
		user: server.user,
		password: server.password,
		database,
		ssl: server.ssl,
		max: 4,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
	});
}

/**
 * Creates an empty scratch database for the calling test file and drops it after the file's tests.
 * Call it at the top level of an integration test file.
 */
export async function useTestDatabase(): Promise<TestDatabase> {
	const server = inject("postgres");
	const name = `tingbok_test_${randomBytes(6).toString("hex")}`;
	const admin = connect(server, server.database);
	// raw-sql: CREATE DATABASE is DDL, and identifiers cannot be bound as parameters.
	await admin.unsafe(`CREATE DATABASE "${name}"`);
	const sql = connect(server, name);
	afterAll(async () => {
		await sql.end();
		// raw-sql: DROP DATABASE is DDL; WITH (FORCE) ends connections a failed test left open.
		await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
		await admin.end();
	});
	return {
		sql,
		env: {
			DB_HOST: server.host,
			DB_PORT: String(server.port),
			DB_NAME: name,
			DB_USER: server.user,
			DB_PASSWORD: server.password,
			DB_SSL: server.ssl ? "no-verify" : "off",
		},
	};
}
