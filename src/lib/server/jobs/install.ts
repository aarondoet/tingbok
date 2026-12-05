/**
 * Installs the job queue's schema and queues at startup, as the schema owner, and grants the app
 * login (`DB_USER`) what enqueueing and working need. Like the core migrations (ADR 0022), every
 * instance runs it, one at a time under an advisory lock. Nothing at runtime needs DDL.
 */
import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { type Config, dbConnectionOptions } from "../config.ts";
import { type Database, connect } from "../db/client.ts";
import { type Logger, logger } from "../log.ts";
import {
	createQueues,
	JOBS_SCHEMA,
	pgOptions,
	queueErrorListener,
} from "./boss.ts";
import type { JobDefinition } from "./types.ts";

/** The advisory lock of queue installs ("tingbok" and 3 as one 64-bit number). */
export const JOBS_INSTALL_LOCK = "8388077803380304643";

export async function installJobs(
	config: Config,
	definitions: readonly JobDefinition[],
	log: Pick<Logger, "error"> = logger,
): Promise<void> {
	const owner = dbConnectionOptions(config.db, "migrate");
	// One connection holds the session lock, so no other instance installs meanwhile.
	const { db, close } = connect(owner, 1);
	try {
		// raw-sql: a session-level advisory lock; it is released when the connection closes.
		await db.execute(
			sql`SELECT pg_advisory_lock(${JOBS_INSTALL_LOCK}::bigint)`,
		);
		const boss = new PgBoss({
			...pgOptions(owner, 1),
			schema: JOBS_SCHEMA,
			migrate: true,
			createSchema: true,
			supervise: false,
			schedule: false,
			registerInstance: false,
		});
		boss.on("error", queueErrorListener(log));
		await boss.start();
		try {
			await createQueues(boss, definitions);
		} finally {
			await boss.stop({ graceful: false, close: true });
		}
		const app = config.db.user;
		if (config.db.migrator && config.db.migrator.user !== app) {
			await grantAppPrivileges(db, app);
		}
	} finally {
		await close();
	}
}

/**
 * Grants the app login the queue's tables, sequences and functions. Re-applied on every install,
 * after the queues exist, so the partitions of new queues are covered too.
 */
async function grantAppPrivileges(db: Database, app: string): Promise<void> {
	const role = sql.identifier(app);
	const schema = sql.identifier(JOBS_SCHEMA);
	await db.transaction(async (tx) => {
		// raw-sql: GRANT is DDL; neither query builder expresses it.
		await tx.execute(sql`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
		// raw-sql: DML on the queue's tables only (enqueue, fetch, settle, read counts).
		await tx.execute(
			sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`,
		);
		// raw-sql: the queue's tables draw their identifiers from sequences.
		await tx.execute(
			sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`,
		);
		// raw-sql: the queue's functions run inside the app's statements.
		await tx.execute(
			sql`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${schema} TO ${role}`,
		);
	});
}
