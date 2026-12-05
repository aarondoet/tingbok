/**
 * Readiness: whether this instance should take traffic. The database answers, its schema is in the
 * range this code supports (#lib/server/db/schema-status.ts), and its job queue connection answers.
 * The bus joins later. The answer names no host, user or secret.
 */
import { sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { type SchemaStatus, schemaStatus } from "./db/schema-status.ts";
import type { Logger } from "./log.ts";
import type { JobsCheck } from "./jobs/index.ts";

export type Check<T = object> =
	({ status: "ok" } & T) | ({ status: "fail" } & T) | { status: "unknown" };

export type Readiness = {
	status: "ready" | "not-ready";
	checks: {
		database: Check;
		schema: Check<Omit<SchemaStatus, "ok">>;
		jobs: JobsCheck;
	};
};

export async function checkReadiness(
	db: Database,
	code: number,
	log: Pick<Logger, "warn">,
	jobs: () => Promise<JobsCheck>,
): Promise<Readiness> {
	try {
		// raw-sql: the cheapest round trip that proves the database answers.
		await db.execute(sql`SELECT 1`);
	} catch (error) {
		log.warn({ err: error }, "Readiness: the database does not answer");
		return {
			status: "not-ready",
			checks: {
				database: { status: "fail" },
				schema: { status: "unknown" },
				jobs: { status: "unknown" },
			},
		};
	}
	const { ok, ...schema } = await schemaStatus(db, code);
	const queue = await jobs();
	return {
		status: ok && queue.status !== "fail" ? "ready" : "not-ready",
		checks: {
			database: { status: "ok" },
			schema: { status: ok ? "ok" : "fail", ...schema },
			jobs: queue,
		},
	};
}
