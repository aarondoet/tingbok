import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import type { DbConnectionOptions } from "../config.ts";
import { relations } from "./relations.ts";

/** The pool, with its postgres.js client (`$client`) for what Drizzle cannot do (reserved connections). */
export type Database = PostgresJsDatabase<typeof relations> & { $client: Sql };
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type Connection = {
	db: Database;
	/** Closes every connection of the pool. */
	close: () => Promise<void>;
};

/** Opens a pool: postgres.js with a UTC session time zone, wrapped by Drizzle with the core relations. */
export function connect(options: DbConnectionOptions, max: number): Connection {
	const client = postgres({
		...options,
		max,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
	});
	return {
		db: drizzle({ client, relations }),
		close: () => client.end(),
	};
}
