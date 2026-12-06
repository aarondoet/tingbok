import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import type { Database } from "../db/client.ts";

const core = vi.hoisted(() => ({
	dispatchEvents: vi.fn<(deps: unknown) => Promise<number>>(async () => 0),
	deliverEvent: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
	cleanupOutbox: vi.fn<(...args: unknown[]) => Promise<number>>(async () => 0),
}));
vi.mock("./core.ts", async (original) => ({
	...(await original<typeof import("./core.ts")>()),
	...core,
}));
vi.mock("#lib/time/timezone.ts", () => ({
	getTimezone: vi.fn(async () => "Europe/Berlin"),
}));

const { DELIVER_RETRY_LIMIT } = await import("./core.ts");
const { DISPATCH_CRON, OUTBOX_CLEANUP_CRON, outboxJobs } =
	await import("./jobs.ts");
const { createHandlerRegistry } = await import("./registry.ts");

const database = {} as Database;
const handlers = createHandlerRegistry();
const queue = { enqueue: vi.fn(async () => "id") };

async function definitions(extra: object = {}) {
	return outboxJobs({
		database,
		handlers,
		jobs: () => queue,
		clock: new FakeClock("2026-02-01T00:00:00Z").now,
		...extra,
	});
}

describe("outboxJobs", () => {
	it("dispatches every minute as a keyed job, with the instance's queue", async () => {
		const [dispatch] = await definitions();
		expect(dispatch).toMatchObject({
			name: "core:outbox/dispatch",
			keyed: true,
			schedule: { cron: DISPATCH_CRON, tz: "Europe/Berlin" },
		});
		expect(DISPATCH_CRON).toBe("* * * * *");
		await dispatch!.handler({}, { id: "1", attempt: 0 });
		expect(core.dispatchEvents).toHaveBeenCalledWith(
			expect.objectContaining({ database, handlers, jobs: queue }),
		);
	});

	it("delivers one delivery per job and marks the last attempt final", async () => {
		const [, deliver] = await definitions();
		expect(deliver).toMatchObject({
			name: "core:outbox/deliver",
			keyed: true,
			retry: { limit: DELIVER_RETRY_LIMIT },
		});
		expect(deliver!.schedule).toBeUndefined();
		await deliver!.handler({ deliveryId: "d1" }, { id: "j", attempt: 2 });
		await deliver!.handler(
			{ deliveryId: "d1" },
			{ id: "j", attempt: DELIVER_RETRY_LIMIT },
		);
		expect(
			core.deliverEvent.mock.calls.map(([, id, run]) => [id, run]),
		).toEqual([
			["d1", { attempt: 2, final: false }],
			["d1", { attempt: DELIVER_RETRY_LIMIT, final: true }],
		]);
	});

	it("cleans up daily and logs only when it removed something", async () => {
		const log = { info: vi.fn() };
		const [, , cleanup] = await definitions({ log });
		expect(cleanup).toMatchObject({
			name: "core:outbox/cleanup",
			schedule: { cron: OUTBOX_CLEANUP_CRON, tz: "Europe/Berlin" },
		});
		await cleanup!.handler({}, { id: "1", attempt: 0 });
		expect(log.info).not.toHaveBeenCalled();
		core.cleanupOutbox.mockResolvedValueOnce(3);
		await cleanup!.handler({}, { id: "2", attempt: 0 });
		expect(log.info).toHaveBeenCalledWith(
			{ removed: 3 },
			"Removed 3 delivered outbox event(s)",
		);
	});

	it("uses the system clock and the logger by default", async () => {
		const [dispatch, , cleanup] = await outboxJobs({
			database,
			handlers,
			jobs: () => queue,
		});
		await dispatch!.handler({}, { id: "1", attempt: 0 });
		const [{ clock }] = core.dispatchEvents.mock.calls.at(-1) as [
			{ clock: () => unknown },
		];
		expect(clock()).toBeInstanceOf(Temporal.Instant);
		core.cleanupOutbox.mockResolvedValueOnce(1);
		await cleanup!.handler({}, { id: "3", attempt: 0 });
	});
});
