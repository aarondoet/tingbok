import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { appendAudit, type AuditEntry } from "../audit/log.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "./client.ts";
import { migrateDatabase } from "./migrate.ts";
import { MIGRATIONS_FOLDER } from "./schema-status.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db, MIGRATIONS_FOLDER);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

const clock = new FakeClock("2026-01-05T09:00:00Z");
const entry = (action: string): AuditEntry => ({
	action,
	actor: { kind: "system" },
});

/** A transaction-level advisory lock that the test takes on purpose. */
const LOCK = 4_242_001;

// raw-sql: a deliberate advisory lock, the second lock of the deadlock.
const lock = (tx: { execute: (query: ReturnType<typeof sql>) => unknown }) =>
	tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK})`);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(async () => {
	// raw-sql: clears the audit log between tests with the guard switched off, as the purge does.
	await database.sql.unsafe(`
		ALTER TABLE audit_log DISABLE TRIGGER audit_log_guard;
		DELETE FROM audit_log;
		ALTER TABLE audit_log ENABLE TRIGGER audit_log_guard;`);
	clock.set("2026-01-05T09:00:00Z");
});

describe("a deadlock between an audited write and a lock taken in the other order", () => {
	it("is retried, so both transactions commit and no entry of the failed attempt remains", async () => {
		// The audited transaction appends first (holding the audit lock) and then takes LOCK.
		const audited = db.transaction(async (tx) => {
			await appendAudit(tx, entry("core:test.audited"), clock.now);
			await sleep(300);
			await lock(tx);
			return "audited";
		});
		await sleep(100);
		// The other transaction takes LOCK first and then appends, waiting for the audit lock.
		const other = db.transaction(async (tx) => {
			await lock(tx);
			await appendAudit(tx, entry("core:test.other"), clock.now);
			return "other";
		});

		await expect(Promise.all([audited, other])).resolves.toEqual([
			"audited",
			"other",
		]);
		const actions = (
			await db.query.auditLog.findMany({ orderBy: { seq: "asc" } })
		).map((row) => row.action);
		expect(actions.sort()).toEqual(["core:test.audited", "core:test.other"]);
	});
});
