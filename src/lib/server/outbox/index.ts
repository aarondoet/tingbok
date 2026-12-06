/**
 * The instance's outbox (docs/adr/0030-transactional-outbox.md). A state change calls
 * `emit(tx, event)` in its own transaction; the event is delivered to the registered handlers
 * after commit, at least once. Handlers register once at startup with `outboxHandlers`.
 */
import { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/client.ts";
import { db } from "../db/index.ts";
import { jobs } from "../jobs/index.ts";
import { type DeadDelivery, type OutboxEventInput } from "./types.ts";
import {
	emitEvent,
	listDeadDeliveries,
	redeliverDead,
	relayEvent as relayCoreEvent,
} from "./core.ts";

export { outboxJobs } from "./jobs.ts";
export { createHandlerRegistry, outboxHandlers } from "./registry.ts";
export type { HandlerRegistry } from "./registry.ts";
export type {
	DeadDelivery,
	OutboxAttempt,
	OutboxEvent,
	OutboxEventInput,
	OutboxHandler,
} from "./types.ts";

/**
 * Records an event in the caller's transaction. It is delivered after the transaction commits and
 * never when it rolls back. Returns the event's id.
 */
export function emit(
	tx: Transaction,
	event: OutboxEventInput,
): Promise<string> {
	return emitEvent(tx, event, jobs());
}

/**
 * Records an event a plugin committed in its own schema, under the event's id, in the caller's
 * transaction (plugin relay, docs/adr/0036). Returns whether the event was new.
 */
export function relay(
	tx: Transaction,
	event: OutboxEventInput & { id: string },
): Promise<boolean> {
	return relayCoreEvent(tx, event, jobs());
}

/** The deliveries that failed after their last retry, newest first. */
export function deadDeliveries(limit?: number): Promise<DeadDelivery[]> {
	return listDeadDeliveries(db(), limit);
}

/** Retries a dead delivery. Returns false when it is not dead. */
export function redeliver(deliveryId: string): Promise<boolean> {
	return redeliverDead(db(), jobs(), () => Temporal.Now.instant(), deliveryId);
}
