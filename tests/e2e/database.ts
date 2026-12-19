/*
 * The database of an end-to-end app instance: with `DB_NAME` set (CI's service container, or a local server
 * whose user may create databases), a fresh scratch database on that server; otherwise a Testcontainers
 * `postgres:19`. Used by `server.ts` (the built app) and `dev-server.ts` (the development server).
 */
import { randomBytes } from "node:crypto";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import postgres from "postgres";
import {
	POSTGRES_COMMAND,
	POSTGRES_IMAGE,
} from "../helpers/postgres-global.ts";
import {
	type PostgresServer,
	serverFromEnv,
} from "../helpers/postgres-server.ts";

export type Database = { server: PostgresServer; drop: () => Promise<void> };

async function scratchDatabase(server: PostgresServer): Promise<Database> {
	const name = `tingbok_e2e_${randomBytes(6).toString("hex")}`;
	const admin = postgres({ ...server, max: 1, onnotice: () => {} });
	// raw-sql: CREATE DATABASE is DDL; the name is generated above.
	await admin.unsafe(`CREATE DATABASE "${name}"`);
	return {
		server: { ...server, database: name },
		drop: async () => {
			// raw-sql: DDL; WITH (FORCE) ends the app's remaining connections.
			await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
			await admin.end();
		},
	};
}

async function containerDatabase(): Promise<Database> {
	const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
		.withCommand(POSTGRES_COMMAND)
		.withDatabase("tingbok_e2e")
		.start();
	return {
		server: {
			host: container.getHost(),
			port: container.getPort(),
			user: container.getUsername(),
			password: container.getPassword(),
			database: container.getDatabase(),
			ssl: false,
		},
		drop: async () => {
			await container.stop();
		},
	};
}

/** A database for one app instance; `drop` removes it when the instance stops. */
export async function startDatabase(): Promise<Database> {
	const external = serverFromEnv(process.env);
	return external ? scratchDatabase(external) : containerDatabase();
}
