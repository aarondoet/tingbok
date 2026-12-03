import { afterAll, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { verifyAuditChain } from "./chain.ts";
import { appendAudit } from "./log.ts";
import { runAuditPurge } from "./purge-command.ts";

const database = await useTestDatabase();
const config = configFor(database, { AUDIT_RETENTION_DAYS: "30" });
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 1);
afterAll(close);
const clock = new FakeClock("2026-01-01T00:00:00Z");

describe("runAuditPurge", () => {
	it("deletes the entries older than the retention as the purge login", async () => {
		for (const action of ["core:test.old", "core:test.recent"]) {
			await appendAudit(db, { action, actor: { kind: "system" } }, clock.now);
			clock.advance({ hours: 24 * 40 });
		}
		const log = { info: vi.fn(), error: vi.fn() };
		expect(await runAuditPurge(config, [], { clock: clock.now, log })).toBe(0);
		expect(log.info).toHaveBeenCalledExactlyOnceWith(
			{ deleted: 1, before: "2026-02-20T00:00:00Z", days: 30 },
			"Deleted 1 audit entries older than 30 days",
		);
		expect(
			(await db.query.auditLog.findMany({ orderBy: { seq: "asc" } })).map(
				(row) => [row.action, row.actorId],
			),
		).toEqual([
			["core:test.recent", null],
			["core:audit.purged", "audit-purge"],
		]);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 2 });
	});

	it("exits with 2 for unusable arguments and 1 when the purge fails", async () => {
		const log = { info: vi.fn(), error: vi.fn() };
		expect(await runAuditPurge(config, ["--older-than-days=0"], { log })).toBe(
			2,
		);
		expect(log.error).toHaveBeenCalledWith(
			"--older-than-days must be a whole number of days (1 or more)",
		);
		const unreachable = configFor(database, { DB_PORT: "1" });
		expect(
			await runAuditPurge(unreachable, ["--older-than-days=1"], { log }),
		).toBe(1);
		expect(log.error).toHaveBeenLastCalledWith(
			{ err: expect.any(Error) },
			"Could not purge the audit log",
		);
	});

	it("uses the real clock and logger by default", async () => {
		expect(await runAuditPurge(config, ["--older-than-days=3650"])).toBe(0);
	});
});
