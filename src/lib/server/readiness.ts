/**
 * Readiness: whether this instance should take traffic. The database answers, its schema is in the
 * range this code supports (#lib/server/db/schema-status.ts), its job queue connection answers and
 * its stored-file storage is usable and its bus connection hears its own heartbeat. A bus that is
 * only degraded keeps the instance ready. The answer names no host, user, path or secret.
 */
import { sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { type SchemaStatus, schemaStatus } from "./db/schema-status.ts";
import type { BusCheck } from "./bus/index.ts";
import type { Logger } from "./log.ts";
import type { JobsCheck } from "./jobs/index.ts";
import type { StorageCheck } from "./storage/health.ts";

export type Check<T = object> =
	({ status: "ok" } & T) | ({ status: "fail" } & T) | { status: "unknown" };

export type Readiness = {
	status: "ready" | "not-ready";
	checks: {
		database: Check;
		schema: Check<Omit<SchemaStatus, "ok">>;
		jobs: JobsCheck;
		storage: StorageCheck;
		bus: BusCheck;
	};
};

export async function checkReadiness(
	db: Database,
	code: number,
	log: Pick<Logger, "warn">,
	jobs: () => Promise<JobsCheck>,
	storage: () => Promise<StorageCheck>,
	bus: () => BusCheck,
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
				storage: { status: "unknown" },
				bus: { status: "unknown" },
			},
		};
	}
	const { ok, ...schema } = await schemaStatus(db, code);
	const queue = await jobs();
	const files = await storage();
	const signalling = bus();
	return {
		status:
			ok &&
			queue.status !== "fail" &&
			files.status !== "fail" &&
			signalling.status !== "fail"
				? "ready"
				: "not-ready",
		checks: {
			database: { status: "ok" },
			schema: { status: ok ? "ok" : "fail", ...schema },
			jobs: queue,
			storage: files,
			bus: signalling,
		},
	};
}
