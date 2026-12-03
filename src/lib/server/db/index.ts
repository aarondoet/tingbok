/**
 * The app's database: at startup the instance applies pending migrations (one instance at a time)
 * and then opens its pool as `DB_USER`. Everything else gets the pool from `db()`.
 * The pool is a connection pool, not shared state: every instance has its own.
 */
import { type Config, dbConnectionOptions } from "../config.ts";
import { type Logger, logger } from "../log.ts";
import {
	connect,
	type Connection,
	type Database,
	type Transaction,
} from "./client.ts";
import { migrateDatabase } from "./migrate.ts";
import { codeSchemaVersion, MIGRATIONS_FOLDER } from "./schema-status.ts";

export type { Database, Transaction } from "./client.ts";

let current: { connection: Connection; code: number } | undefined;

type StartOptions = {
	folder?: string;
	exit?: (code: number) => never;
	log?: Pick<Logger, "info" | "fatal">;
};

/**
 * Migrates the database and opens the pool. When the database cannot be migrated (unreachable,
 * a failing migration, missing privileges), it logs why and ends the process with code 1.
 */
export async function startDatabase(
	config: Config,
	{
		folder = MIGRATIONS_FOLDER,
		exit = process.exit,
		log = logger,
	}: StartOptions = {},
): Promise<void> {
	try {
		const { applied, version } = await migrateDatabase(config.db, folder);
		log.info(
			{ applied, schemaVersion: version },
			applied === 0
				? `Database schema is up to date (version ${version})`
				: `Applied ${applied} migration(s); database schema version ${version}`,
		);
	} catch (error) {
		log.fatal(
			{ err: error },
			"Could not migrate the database; check that it is reachable and that the migrating login owns the schema",
		);
		return exit(1);
	}
	current = {
		connection: connect(dbConnectionOptions(config.db), config.db.poolMax),
		code: codeSchemaVersion(folder),
	};
}

/** The instance's pool. */
export function db(): Database {
	return started().connection.db;
}

/**
 * Runs `work` in one transaction: committed when it resolves, rolled back when it throws. Every
 * write that changes more than one row, or a row plus an invariant, goes through one.
 */
export function transaction<T>(
	work: (tx: Transaction) => Promise<T>,
	database: Database = db(),
): Promise<T> {
	return database.transaction(work);
}

/** The number of migrations the running code ships (its schema version). */
export function codeVersion(): number {
	return started().code;
}

/** Closes the pool (shutdown and tests). */
export async function stopDatabase(): Promise<void> {
	const connection = current?.connection;
	current = undefined;
	await connection?.close();
}

function started() {
	if (!current) throw new Error("The database was used before startDatabase()");
	return current;
}
