import { describe, expect, it, vi } from "vitest";
import { Secret } from "../config/secret.ts";
import type { StorageConfig } from "../config.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { Temporal } from "#lib/time/temporal.ts";
import * as cleanup from "./cleanup.ts";

vi.mock("#lib/time/timezone.ts", () => ({
	getTimezone: vi.fn(async () => "Europe/Berlin"),
}));
vi.mock("./cleanup.ts", () => ({
	cleanupPending: vi.fn(async () => 2),
	cleanupDeleting: vi.fn(async () => 3),
	cleanupOrphans: vi.fn(async () => 4),
}));

const { CLEANUP_CRON, ORPHAN_SWEEP_CRON, storageJobs } =
	await import("./jobs.ts");

const config: StorageConfig = {
	backend: { kind: "local", dir: "/unused" },
	linkKey: new Secret("k"),
	pendingGraceSeconds: 3600,
	orphanGraceSeconds: 7200,
};
const run = { id: "1", attempt: 0 };
const clock = new FakeClock("2026-06-01T00:00:00Z");

async function definitions(log = { info: vi.fn() }) {
	const list = await storageJobs({
		database: {} as never,
		storage: {} as never,
		config,
		clock: clock.now,
		log,
	});
	const byName = new Map(list.map((job) => [job.name, job]));
	return { list, byName, log };
}

describe("storageJobs", () => {
	it("registers the three cleanup jobs with a retry policy", async () => {
		const { list } = await definitions();
		expect(list.map((job) => job.name)).toEqual([
			"storage:cleanup/pending",
			"storage:cleanup/deleting",
			"storage:cleanup/orphans",
		]);
		for (const job of list) {
			expect(job.retry).toEqual({
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			});
		}
	});

	it("schedules the pending and deleting cleanups every ten minutes and the orphan sweep daily, in the instance zone", async () => {
		const { byName } = await definitions();
		expect(CLEANUP_CRON).toBe("*/10 * * * *");
		expect(ORPHAN_SWEEP_CRON).toBe("15 4 * * *");
		expect(byName.get("storage:cleanup/pending")!.schedule).toEqual({
			cron: CLEANUP_CRON,
			tz: "Europe/Berlin",
		});
		expect(byName.get("storage:cleanup/deleting")!.schedule).toEqual({
			cron: CLEANUP_CRON,
			tz: "Europe/Berlin",
		});
		expect(byName.get("storage:cleanup/orphans")!.schedule).toEqual({
			cron: ORPHAN_SWEEP_CRON,
			tz: "Europe/Berlin",
		});
	});

	it("runs the pending cleanup and logs the abandoned uploads", async () => {
		const { byName, log } = await definitions();
		await byName.get("storage:cleanup/pending")!.handler({}, run);
		expect(cleanup.cleanupPending).toHaveBeenCalled();
		expect(log.info).toHaveBeenCalledWith(
			{ abandoned: 2 },
			"Abandoned 2 stored file upload(s) that were never committed",
		);
	});

	it("runs the deleting cleanup and logs the removals", async () => {
		const { byName, log } = await definitions();
		await byName.get("storage:cleanup/deleting")!.handler({}, run);
		expect(log.info).toHaveBeenCalledWith(
			{ removed: 3 },
			"Removed 3 deleted stored file(s)",
		);
	});

	it("runs the orphan sweep with the configured grace period", async () => {
		const { byName, log } = await definitions();
		await byName.get("storage:cleanup/orphans")!.handler({}, run);
		expect(cleanup.cleanupOrphans).toHaveBeenCalledWith(
			expect.objectContaining({ graceSeconds: 7200 }),
		);
		expect(log.info).toHaveBeenCalledWith(
			{ removed: 4 },
			"Removed 4 stored object(s) that no file row names",
		);
	});

	it("logs nothing when the pending cleanup abandons nothing or the sweep removes nothing", async () => {
		vi.mocked(cleanup.cleanupPending).mockResolvedValueOnce(0);
		vi.mocked(cleanup.cleanupOrphans).mockResolvedValueOnce(0);
		const { byName, log } = await definitions();
		await byName.get("storage:cleanup/pending")!.handler({}, run);
		await byName.get("storage:cleanup/orphans")!.handler({}, run);
		expect(log.info).not.toHaveBeenCalled();
	});

	it("logs nothing when a run finds nothing to do", async () => {
		vi.mocked(cleanup.cleanupDeleting).mockResolvedValueOnce(0);
		const { byName, log } = await definitions();
		await byName.get("storage:cleanup/deleting")!.handler({}, run);
		expect(log.info).not.toHaveBeenCalled();
	});

	it("uses the system clock and the server logger when none is given", async () => {
		const list = await storageJobs({
			database: {} as never,
			storage: {} as never,
			config,
		});
		await list[0]!.handler({}, run);
		const { clock } = vi.mocked(cleanup.cleanupPending).mock.calls.at(-1)![0];
		expect(clock()).toBeInstanceOf(Temporal.Instant);
	});
});
