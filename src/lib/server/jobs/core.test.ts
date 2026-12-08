import { describe, expect, it, vi } from "vitest";
import type { Config } from "../config.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";

const purge = vi.hoisted(() => ({
	purgeAuditDays: vi.fn(async () => ({
		deleted: 3,
		before: { toString: () => "2026-01-01T00:00:00Z" },
	})),
}));
vi.mock("../audit/purge-command.ts", () => purge);
const updates = vi.hoisted(() => ({
	runUpdateCheck: vi.fn(async () => [
		{ specifier: "github.com/acme/x@v1.0.0", status: "newer" },
		{ specifier: "npm:tingbok-budget", status: "not-checked" },
	]),
}));
vi.mock("../../plugin-runtime/update-check.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("../../plugin-runtime/update-check.ts")
	>()),
	runUpdateCheck: updates.runUpdateCheck,
}));
vi.mock("#lib/time/timezone.ts", () => ({
	getTimezone: vi.fn(async () => "Europe/Berlin"),
}));

const { AUDIT_PURGE_CRON, coreJobs } = await import("./core.ts");
const { PLUGIN_UPDATE_CRON } =
	await import("../../plugin-runtime/update-check.ts");

function config(retentionDays: number | undefined, enabled = false): Config {
	return {
		db: {},
		audit: { retentionDays },
		pluginUpdates: { enabled },
	} as unknown as Config;
}

const run = { id: "1", attempt: 0 };
const clock = new FakeClock("2026-02-01T00:00:00Z");

describe("coreJobs", () => {
	it("schedules the audit purge daily in the instance zone while retention is set", async () => {
		const [job] = await coreJobs(config(30), { clock: clock.now });
		expect(job!.name).toBe("core:audit/purge");
		expect(job!.schedule).toEqual({
			cron: AUDIT_PURGE_CRON,
			tz: "Europe/Berlin",
		});
		expect(AUDIT_PURGE_CRON).toBe("30 3 * * *");
	});

	it("does not schedule the purge without a retention", async () => {
		const [job] = await coreJobs(config(undefined));
		expect(job!.schedule).toBeUndefined();
	});

	it("purges the audit entries older than the retention and logs the result", async () => {
		const log = { info: vi.fn() };
		const [job] = await coreJobs(config(30), { clock: clock.now, log });
		await job!.handler({}, run);
		expect(purge.purgeAuditDays).toHaveBeenCalledWith(
			expect.anything(),
			30,
			clock.now,
		);
		expect(log.info).toHaveBeenCalledWith(
			{ deleted: 3, before: "2026-01-01T00:00:00Z", days: 30 },
			"Deleted 3 audit entries older than 30 days",
		);
	});

	it("does nothing when a run finds no retention", async () => {
		purge.purgeAuditDays.mockClear();
		const [job] = await coreJobs(config(undefined));
		await job!.handler({}, run);
		expect(purge.purgeAuditDays).not.toHaveBeenCalled();
	});

	it("schedules the update check daily while PLUGIN_UPDATE_CHECK is on, and not otherwise", async () => {
		const [, check] = await coreJobs(config(undefined, true), {
			clock: clock.now,
		});
		expect(check!.name).toBe("core:plugin-updates/check");
		expect(check!.schedule).toEqual({
			cron: PLUGIN_UPDATE_CRON,
			tz: "Europe/Berlin",
		});
		expect(PLUGIN_UPDATE_CRON).toBe("0 4 * * *");
		const [, off] = await coreJobs(config(undefined, false));
		expect(off!.schedule).toBeUndefined();
	});

	it("runs the update check and logs its outcome only while it is on", async () => {
		const log = { info: vi.fn() };
		updates.runUpdateCheck.mockClear();
		const [, off] = await coreJobs(config(undefined, false), { log });
		await off!.handler({}, run);
		expect(updates.runUpdateCheck).not.toHaveBeenCalled();

		const [, on] = await coreJobs(config(undefined, true), {
			clock: clock.now,
			log,
		});
		await on!.handler({}, run);
		expect(updates.runUpdateCheck).toHaveBeenCalledWith({ now: clock.now() });
		expect(log.info).toHaveBeenCalledWith(
			{ plugins: 2, newer: 1 },
			"Checked 2 pinned plugins for updates",
		);
	});
});
