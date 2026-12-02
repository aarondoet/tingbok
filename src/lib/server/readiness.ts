/**
 * Readiness: whether this instance should take traffic. For now: the database answers, and its
 * schema is in the range this code supports (#lib/server/db/schema-status.ts). The bus and the
 * job queue join later. The answer names no host, user or secret.
 */
import { sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { type SchemaStatus, schemaStatus } from "./db/schema-status.ts";
import type { Logger } from "./log.ts";

export type Check<T = object> =
	({ status: "ok" } & T) | ({ status: "fail" } & T) | { status: "unknown" };

export type Readiness = {
	status: "ready" | "not-ready";
	checks: {
		database: Check;
		schema: Check<Omit<SchemaStatus, "ok">>;
	};
};

export async function checkReadiness(
	db: Database,
	code: number,
	log: Pick<Logger, "warn">,
): Promise<Readiness> {
	try {
		// raw-sql: the cheapest round trip that proves the database answers.
		await db.execute(sql`SELECT 1`);
	} catch (error) {
		log.warn({ err: error }, "Readiness: the database does not answer");
		return {
			status: "not-ready",
			checks: { database: { status: "fail" }, schema: { status: "unknown" } },
		};
	}
	const { ok, ...schema } = await schemaStatus(db, code);
	return {
		status: ok ? "ready" : "not-ready",
		checks: {
			database: { status: "ok" },
			schema: { status: ok ? "ok" : "fail", ...schema },
		},
	};
}
