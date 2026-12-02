/**
 * Applies the core migrations. Every instance calls this at startup (and `node build/migrate.js`
 * does on demand): a session-level advisory lock lets one run at a time, and a run that finds
 * every migration applied changes nothing. Drizzle applies all pending migrations in one
 * transaction, so a failing migration leaves the schema as it was.
 *
 * With a separate migrator login (`DB_MIGRATE_USER`), the run then grants the app login
 * (`DB_USER`) what it needs on the core tables: read and write by default, less where
 * `APP_PRIVILEGES` says so. The grants are re-applied on every run, so they follow the schema.
 */
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { is, sql } from "drizzle-orm";
import type { DbConfig } from "../config.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect, type Database } from "./client.ts";
import * as schema from "./schema/index.ts";
import { databaseSchemaVersion, MIGRATIONS_FOLDER } from "./schema-status.ts";

/** The advisory lock key of migration runs ("tingbok" and 1 as one 64-bit number). */
export const MIGRATION_LOCK = "8388077803380304641";

export type Privilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

const READ_WRITE: readonly Privilege[] = [
	"SELECT",
	"INSERT",
	"UPDATE",
	"DELETE",
];

/** The app login's privileges on core tables that differ from read and write. */
export const APP_PRIVILEGES: Readonly<Record<string, readonly Privilege[]>> = {
	// Written only by migrations.
	schema_version: ["SELECT"],
};

/** The names of the core tables (schema `public`). */
export function coreTables(): string[] {
	return (Object.values(schema) as unknown[])
		.filter((value): value is PgTable => is(value, PgTable))
		.map((table) => getTableConfig(table))
		.filter((config) => config.schema === undefined)
		.map((config) => config.name);
}

export type MigrationResult = {
	/** Migrations applied by this run. */
	applied: number;
	/** The schema version afterwards. */
	version: number;
};

export async function migrateDatabase(
	config: DbConfig,
	folder: string = MIGRATIONS_FOLDER,
): Promise<MigrationResult> {
	// One connection, so the session lock and the migration share it.
	const { db, close } = connect(dbConnectionOptions(config, "migrate"), 1);
	try {
		// raw-sql: a session-level advisory lock; it is released when the connection closes.
		await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK}::bigint)`);
		const before = await databaseSchemaVersion(db);
		await migrate(db, { migrationsFolder: folder });
		if (config.migrator && config.migrator.user !== config.user) {
			await grantAppPrivileges(db, config.user);
		}
		const version = await databaseSchemaVersion(db);
		return { applied: version - before, version };
	} finally {
		await close();
	}
}

async function grantAppPrivileges(db: Database, app: string): Promise<void> {
	const role = sql.identifier(app);
	await db.transaction(async (tx) => {
		// raw-sql: GRANT and REVOKE are DDL; neither query builder expresses them.
		await tx.execute(sql`GRANT USAGE ON SCHEMA public, drizzle TO ${role}`);
		// raw-sql: the app reads the schema version for its readiness check.
		await tx.execute(
			sql`GRANT SELECT ON drizzle.__drizzle_migrations TO ${role}`,
		);
		for (const table of coreTables()) {
			const privileges = APP_PRIVILEGES[table] ?? READ_WRITE;
			const name = sql.identifier(table);
			// raw-sql: resets the table's grants, so a narrowed privilege list takes effect.
			await tx.execute(sql`REVOKE ALL ON ${name} FROM ${role}`);
			// raw-sql: the privilege keywords come from the constant list above, never from input.
			await tx.execute(
				sql`GRANT ${sql.raw(privileges.join(", "))} ON ${name} TO ${role}`,
			);
		}
		// raw-sql: identity and serial columns draw from sequences.
		await tx.execute(
			sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`,
		);
	});
}
