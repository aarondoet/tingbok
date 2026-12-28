import { afterAll, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { appendAudit } from "../audit/log.ts";
import { startDatabase, stopDatabase, db } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { startStorage, stopStorage } from "../storage/index.ts";
import { checkJobs, jobs, startJobs, stopJobs } from "./index.ts";

const database = await useTestDatabase();
afterAll(async () => {
	stopStorage();
	await stopJobs();
	await stopDatabase();
});

const log = {
	fatal: vi.fn(),
	info: vi.fn(),
	error: vi.fn(),
	warn: vi.fn(),
};

async function until(check: () => Promise<boolean>, timeout = 20_000) {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline)
			throw new Error("The condition did not hold in time");
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

describe("the instance's job queue", () => {
	it("runs the daily audit purge through the queue, as the purge login", async () => {
		const config = configFor(database, { AUDIT_RETENTION_DAYS: "30" });
		await migrateDatabase(config.db);
		await startDatabase(config, {
			log: { info: vi.fn(), fatal: vi.fn() } as never,
		});
		// Entries from January and from December: only January is older than 30 days.
		await appendAudit(
			db(),
			{ action: "core:test.old", actor: { kind: "system" } },
			new FakeClock("2026-01-02T00:00:00Z").now,
		);
		await appendAudit(
			db(),
			{ action: "core:test.recent", actor: { kind: "system" } },
			new FakeClock("2026-12-02T00:00:00Z").now,
		);

		await startStorage(config, { log });
		await startJobs(config, { log });
		expect(await checkJobs()).toMatchObject({ status: "ok" });
		await jobs().enqueue("core:audit/purge", {});

		await until(async () => {
			const rows = await db().query.auditLog.findMany({
				columns: { action: true },
			});
			// The log line follows the commit, so wait for it too.
			return (
				!rows.some((row) => row.action === "core:test.old") &&
				vi
					.mocked(log.info)
					.mock.calls.some((call) =>
						JSON.stringify(call).includes("audit entries"),
					)
			);
		});
		expect(log.info).toHaveBeenCalledWith(
			expect.objectContaining({ days: 30 }),
			expect.stringContaining("Deleted 1 audit entries older than 30 days"),
		);
		await stopJobs();
	});

	it("enqueues without working on an instance whose workers are disabled", async () => {
		const config = configFor(database, { WORKER_DISABLED: "1" });
		await startStorage(config, { log });
		await startJobs(config, { log });
		expect(log.info).toHaveBeenCalledWith(
			expect.objectContaining({ mode: "disabled" }),
			"Job workers are disabled on this instance; it enqueues jobs only",
		);
		expect(await jobs().enqueue("core:audit/purge", {})).not.toBeNull();
		await stopJobs();
	});

	it("ends the process when the queue cannot be installed", async () => {
		const exit = vi.fn((code: number) => {
			throw new Error(`exit ${code}`);
		});
		const config = configFor(database, { DB_PORT: "1" });
		await startStorage(config, { log });
		await expect(startJobs(config, { log, exit })).rejects.toThrow("exit 1");
		expect(log.fatal).toHaveBeenCalledWith(
			{ err: expect.any(Error) },
			expect.stringContaining("Could not install the job queue"),
		);
	});
});
