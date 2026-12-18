import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { DbConnectionOptions } from "../config.ts";
import { relations } from "./relations.ts";

export type Database = PostgresJsDatabase<typeof relations>;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type Connection = {
	db: Database;
	/** Closes every connection of the pool. */
	close: () => Promise<void>;
};

/**
 * PostgreSQL's deadlock error (SQLSTATE 40P01). The audit trigger holds its advisory lock until
 * commit, so a transaction that writes a row and then audits can deadlock with one that audits
 * first and then takes the row. The victim is rolled back as a whole, so it can run again.
 */
const DEADLOCK = "40P01";
const MAX_DEADLOCK_ATTEMPTS = 5;

/** Whether the error, or an error it wraps (Drizzle's `cause`), is a deadlock. */
export function isDeadlock(error: unknown): boolean {
	let current: unknown = error;
	for (
		let depth = 0;
		depth < 5 && typeof current === "object" && current;
		depth++
	) {
		if ("code" in current && current.code === DEADLOCK) return true;
		current = "cause" in current ? current.cause : undefined;
	}
	return false;
}

/** Runs `attempt` again when it was rolled back by a deadlock, up to a fixed number of attempts. */
export async function retryDeadlocks<T>(attempt: () => Promise<T>): Promise<T> {
	for (let tries = 1; ; tries++) {
		try {
			return await attempt();
		} catch (error) {
			if (!isDeadlock(error) || tries >= MAX_DEADLOCK_ATTEMPTS) throw error;
		}
	}
}

/**
 * Opens a pool: postgres.js with a UTC session time zone, wrapped by Drizzle with the core
 * relations. Every top-level transaction retries when it is the victim of a deadlock; a
 * transaction in a transaction (a savepoint) is left to its outer one.
 */
export function connect(options: DbConnectionOptions, max: number): Connection {
	const client = postgres({
		...options,
		max,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
	});
	const db = drizzle({ client, relations });
	const transaction = db.transaction.bind(db);
	db.transaction = ((
		run: Parameters<Database["transaction"]>[0],
		config?: Parameters<Database["transaction"]>[1],
	) =>
		retryDeadlocks(() => transaction(run, config))) as Database["transaction"];
	return {
		db,
		close: () => client.end(),
	};
}
