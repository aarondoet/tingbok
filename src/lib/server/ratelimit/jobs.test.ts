import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import type { Database } from "../db/client.ts";

const cleanup = vi.hoisted(() => ({
	cleanupRateLimits: vi.fn<
		(deps: { database: unknown; clock: () => unknown }) => Promise<number>
	>(async () => 2),
}));
vi.mock("./limiter.ts", () => cleanup);
vi.mock("#lib/time/timezone.ts", () => ({
	getTimezone: vi.fn(async () => "Europe/Berlin"),
}));

const { RATELIMIT_CLEANUP_CRON, RATELIMIT_CLEANUP_JOB, rateLimitJobs } =
	await import("./jobs.ts");

const run = { id: "1", attempt: 0 };

describe("rateLimitJobs", () => {
	it("schedules the cleanup hourly in the instance zone, with the system clock by default", async () => {
		const database = {} as Database;
		const [job] = await rateLimitJobs({ database });
		expect(job!.name).toBe(RATELIMIT_CLEANUP_JOB);
		expect(job!.schedule).toEqual({
			cron: RATELIMIT_CLEANUP_CRON,
			tz: "Europe/Berlin",
		});
		expect(RATELIMIT_CLEANUP_CRON).toBe("17 * * * *");
		await job!.handler({}, run);
		const [deps] = cleanup.cleanupRateLimits.mock.calls.at(-1)!;
		expect(deps.clock()).toBeInstanceOf(Temporal.Instant);
	});

	it("runs the cleanup with the database and the injected clock", async () => {
		const database = {} as Database;
		const clock = new FakeClock("2026-02-01T00:00:00Z");
		const [job] = await rateLimitJobs({ database, clock: clock.now });
		await job!.handler({}, run);
		expect(cleanup.cleanupRateLimits).toHaveBeenCalledWith({
			database,
			clock: clock.now,
		});
		expect(clock.now()).toEqual(Temporal.Instant.from("2026-02-01T00:00:00Z"));
	});
});
