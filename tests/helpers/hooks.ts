/**
 * A hook engine on a real database and the real outbox logic, for the tests of core's hook
 * emitters. `engine.hooksFor(plugin)` registers a test plugin's handlers; `deliver()` dispatches the
 * recorded events and runs every pending delivery, as the job queue would (twice is safe: a
 * delivered delivery is skipped).
 */
import { acting } from "../../src/lib/plugin-runtime/acting.ts";
import type { PluginId } from "@tingbok/plugin-sdk";
import { CORE_MODES, createHookEngine } from "@tingbok/plugin-sdk/runtime";
import { FakeClock } from "./clock.ts";
import type { Database, Transaction } from "../../src/lib/server/db/client.ts";
import {
	deliverEvent,
	dispatchEvents,
	emitEvent,
} from "../../src/lib/server/outbox/core.ts";
import { createHandlerRegistry } from "../../src/lib/server/outbox/registry.ts";

export function hookHarness(database: Database, active: PluginId[] = []) {
	const handlers = createHandlerRegistry();
	const jobs = { enqueue: async () => "job" };
	const clock = new FakeClock("2026-12-11T10:00:00Z");
	const engine = createHookEngine<Transaction>({
		acting,
		activeOrder: () => active,
		dependenciesOf: () => [],
		afterHandler: (name, event, deliver) => {
			handlers.register({
				name,
				events: [event],
				handle: (received, attempt) =>
					deliver(received.payload, attempt.attempt, received.id),
			});
		},
		emit: (tx, event) => emitEvent(tx, event, jobs),
		log: { debug() {}, info() {}, warn() {}, error() {} },
		retryLimit: 3,
	});
	return {
		engine,
		hooks: engine.core,
		/** Dispatches the recorded events and runs every pending delivery once. */
		async deliver(): Promise<void> {
			await dispatchEvents({ database, handlers, jobs, clock: clock.now });
			const pending = await database.query.outboxDelivery.findMany({
				where: { state: "pending" },
			});
			for (const delivery of pending) {
				await deliverEvent(
					{ database, handlers, clock: clock.now },
					delivery.id,
					{
						attempt: 0,
						final: false,
					},
				);
			}
		},
	};
}

/** Hooks with no handlers and no outbox: `before` points return their payload, `collect` points an empty list, `after` points do nothing. */
export const noHooks = {
	run: async (
		point: keyof typeof CORE_MODES,
		payload: unknown,
		options?: { tx?: unknown },
	) => {
		if (options?.tx !== undefined) return undefined;
		return CORE_MODES[point].includes("collect") ? [] : payload;
	},
} as import("../../src/lib/server/hook-points.ts").CoreHooks;
