import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "./config.ts";
import { connect } from "./db/client.ts";
import { migrateDatabase } from "./db/migrate.ts";
import { codeSchemaVersion } from "./db/schema-status.ts";
import { checkReadiness } from "./readiness.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const pool = connect(dbConnectionOptions(config.db), 2);
const unreachable = connect(
	dbConnectionOptions(configFor(database, { DB_PORT: "1" }).db),
	1,
);
afterAll(async () => {
	await pool.close();
	await unreachable.close();
});

const code = codeSchemaVersion();
const log = () => ({ warn: vi.fn() });
const notStarted = async () => ({ status: "unknown" as const });
const busUnknown = () => ({ status: "unknown" as const });
const storageOk = async () => ({
	status: "ok" as const,
	backend: "local" as const,
});

describe("checkReadiness", () => {
	it("is ready when the database answers and the schema is in range", async () => {
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				notStarted,
				storageOk,
				busUnknown,
			),
		).toEqual({
			status: "ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "ok", version: code, compatibleFrom: 0, code },
				jobs: { status: "unknown" },
				storage: { status: "ok", backend: "local" },
				bus: { status: "unknown" },
			},
		});
	});

	it("is not ready for code whose migrations are not applied", async () => {
		expect(
			await checkReadiness(
				pool.db,
				code + 1,
				log(),
				notStarted,
				storageOk,
				busUnknown,
			),
		).toMatchObject({
			status: "not-ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "fail", reason: "migrations-pending" },
			},
		});
	});

	it("is not ready for code that a contract migration left behind", async () => {
		// raw-sql: what a later contract migration does to the compatibility record.
		await database.sql`UPDATE schema_version SET compatible_from = ${code + 1}`;
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				notStarted,
				storageOk,
				busUnknown,
			),
		).toMatchObject({
			status: "not-ready",
			checks: { schema: { status: "fail", reason: "code-too-old" } },
		});
		// raw-sql: restores the record.
		await database.sql`UPDATE schema_version SET compatible_from = 0`;
	});

	it("is not ready when the job queue does not answer, and names the queue's health otherwise", async () => {
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				async () => ({ status: "fail" }),
				storageOk,
				busUnknown,
			),
		).toMatchObject({
			status: "not-ready",
			checks: { jobs: { status: "fail" } },
		});
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				async () => ({ status: "ok", queued: 2, active: 1, dead: 0 }),
				storageOk,
				busUnknown,
			),
		).toMatchObject({
			status: "ready",
			checks: { jobs: { status: "ok", queued: 2, active: 1, dead: 0 } },
		});
	});

	it("is not ready when the stored-file storage fails, and says which backend", async () => {
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				notStarted,
				async () => ({
					status: "fail",
					backend: "local",
				}),
				busUnknown,
			),
		).toMatchObject({
			status: "not-ready",
			checks: { storage: { status: "fail", backend: "local" } },
		});
		expect(
			await checkReadiness(
				pool.db,
				code,
				log(),
				notStarted,
				async () => ({
					status: "unknown",
					backend: "s3",
				}),
				busUnknown,
			),
		).toMatchObject({
			status: "ready",
			checks: { storage: { status: "unknown", backend: "s3" } },
		});
	});

	it("is not ready, and logs why, when the database does not answer", async () => {
		const warnings = log();
		const readiness = await checkReadiness(
			unreachable.db,
			code,
			warnings,
			notStarted,
			storageOk,
			busUnknown,
		);
		expect(readiness).toEqual({
			status: "not-ready",
			checks: {
				database: { status: "fail" },
				schema: { status: "unknown" },
				jobs: { status: "unknown" },
				storage: { status: "unknown" },
				bus: { status: "unknown" },
			},
		});
		expect(warnings.warn).toHaveBeenCalledWith(
			{ err: expect.any(Error) },
			"Readiness: the database does not answer",
		);
		expect(JSON.stringify(readiness)).not.toContain(database.env.DB_PASSWORD);
	});

	it("is not ready when no bus heartbeat comes back, but stays ready while the bus is only degraded", async () => {
		const health = { reconnects: 0, queueUsage: 0.9, heartbeatRoundTripMs: 3 };
		expect(
			await checkReadiness(pool.db, code, log(), notStarted, storageOk, () => ({
				status: "fail",
				...health,
			})),
		).toMatchObject({
			status: "not-ready",
			checks: { bus: { status: "fail", reconnects: 0 } },
		});
		expect(
			await checkReadiness(pool.db, code, log(), notStarted, storageOk, () => ({
				status: "degraded",
				...health,
			})),
		).toMatchObject({
			status: "ready",
			checks: { bus: { status: "degraded", queueUsage: 0.9 } },
		});
	});
});
