/**
 * The schema version and the range of code versions it supports (SPEC §13.5, expand/contract).
 *
 * - The **schema version** of a database is the number of core migrations applied to it, counted
 *   in Drizzle's migrations table (written in the same transaction as the migrations).
 * - The **code version** is the number of migrations the running code ships in `drizzle/`.
 * - `schema_version.compatible_from` is raised by contract migrations.
 *
 * An instance is in range when `compatible_from ≤ code ≤ schema version`: its migrations are
 * applied, and no later contract migration removed something it still uses.
 */
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { pgSchema, serial } from "drizzle-orm/pg-core";
import type { Database } from "./client.ts";

/** Where the core migrations live: `drizzle/` in the working directory (`/app/drizzle` in the image). */
export const MIGRATIONS_FOLDER = resolve("drizzle");

/** Drizzle's own bookkeeping table; not part of the core schema (drizzle-kit must not manage it). */
export const drizzleMigrations = pgSchema("drizzle").table(
	"__drizzle_migrations",
	{ id: serial("id").primaryKey() },
);

/** The number of migrations the code ships. */
export function codeSchemaVersion(folder: string = MIGRATIONS_FOLDER): number {
	return readMigrationFiles({ migrationsFolder: folder }).length;
}

/** The number of migrations applied to the database (0 before the first run). */
export async function databaseSchemaVersion(db: Database): Promise<number> {
	// raw-sql: to_regclass looks the table up without failing when it does not exist yet.
	const [row] = await db.execute<{ present: boolean }>(
		sql`SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present`,
	);
	if (!row!.present) return 0;
	return db.$count(drizzleMigrations);
}

export type SchemaStatus = {
	/** In range: the code may run against this database. */
	ok: boolean;
	/** Why not, when not in range. */
	reason?: "migrations-pending" | "code-too-old";
	/** Applied migrations. */
	version: number;
	/** The lowest code version the database supports. */
	compatibleFrom: number;
	/** The running code's version. */
	code: number;
};

export async function schemaStatus(
	db: Database,
	code: number,
): Promise<SchemaStatus> {
	const version = await databaseSchemaVersion(db);
	const record =
		version === 0 ? undefined : await db.query.schemaVersion.findFirst();
	const compatibleFrom = record?.compatibleFrom ?? 0;
	const status = { version, compatibleFrom, code };
	if (code > version)
		return { ok: false, reason: "migrations-pending", ...status };
	if (code < compatibleFrom)
		return { ok: false, reason: "code-too-old", ...status };
	return { ok: true, ...status };
}
