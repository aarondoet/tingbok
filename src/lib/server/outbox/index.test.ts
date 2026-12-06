import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";

const core = vi.hoisted(() => ({
	emitEvent: vi.fn<(...args: unknown[]) => Promise<unknown>>(
		async () => "event-id",
	),
	listDeadDeliveries: vi.fn<(...args: unknown[]) => Promise<unknown>>(
		async () => [],
	),
	redeliverDead: vi.fn<(...args: unknown[]) => Promise<unknown>>(
		async () => true,
	),
	relayEvent: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => true),
}));
vi.mock("./core.ts", () => core);
const queue = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("../jobs/index.ts", () => ({ jobs: () => queue }));
const database = vi.hoisted(() => ({ marker: "db" }));
vi.mock("../db/index.ts", () => ({ db: () => database }));

const { deadDeliveries, emit, redeliver, relay } = await import("./index.ts");

describe("the instance's outbox", () => {
	it("relays a plugin's event through the instance's queue", async () => {
		const tx = {} as never;
		const event = { id: "event-id", name: "fixture:relay", payload: 1 };
		expect(await relay(tx, event)).toBe(true);
		expect(core.relayEvent).toHaveBeenCalledWith(tx, event, queue);
	});

	it("emits through the instance's queue", async () => {
		const tx = {} as never;
		expect(await emit(tx, { name: "core:user.created", payload: 1 })).toBe(
			"event-id",
		);
		expect(core.emitEvent).toHaveBeenCalledWith(
			tx,
			{ name: "core:user.created", payload: 1 },
			queue,
		);
	});

	it("lists dead deliveries from the instance's database", async () => {
		await deadDeliveries(5);
		expect(core.listDeadDeliveries).toHaveBeenCalledWith(database, 5);
	});

	it("redelivers with the instance's queue and the system clock", async () => {
		expect(await redeliver("d1")).toBe(true);
		const [db, jobs, clock, id] = core.redeliverDead.mock.calls[0] as [
			unknown,
			unknown,
			() => unknown,
			string,
		];
		expect([db, jobs, id]).toEqual([database, queue, "d1"]);
		expect(clock()).toBeInstanceOf(Temporal.Instant);
	});
});
