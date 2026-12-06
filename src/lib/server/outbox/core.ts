/**
 * The outbox's logic (SPEC §3.6 A3, ADR 0030), with its dependencies injected:
 *
 * - `emitEvent` inserts the event and enqueues the dispatcher job in the caller's transaction, so
 *   both exist exactly when the change committed;
 * - `dispatchEvents` claims undispatched events (`FOR UPDATE SKIP LOCKED`, so instances share the
 *   work), creates one delivery per handler, enqueues each delivery's job and marks the event
 *   dispatched, all in one transaction;
 * - `deliverEvent` runs one handler for one event outside any transaction and records the outcome;
 * - `redeliverDead` and `listDeadDeliveries` serve the administrator;
 * - `cleanupOutbox` removes events that were delivered everywhere, after a retention period.
 */
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	lt,
	ne,
	notInArray,
} from "drizzle-orm";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import { eventOutbox, outboxDelivery } from "../db/schema/index.ts";
import type { Jobs, JobName } from "../jobs/types.ts";
import type { HandlerRegistry } from "./registry.ts";
import {
	OUTBOX_NAME_PATTERN,
	type DeadDelivery,
	type OutboxEventInput,
} from "./types.ts";

export const DISPATCH_JOB: JobName = "core:outbox/dispatch";
export const DELIVER_JOB: JobName = "core:outbox/deliver";
export const CLEANUP_JOB: JobName = "core:outbox/cleanup";

/** The key that lets one queued dispatcher job cover every event committed before it runs. */
export const DISPATCH_KEY = "dispatch";

/** Events claimed per transaction by the dispatcher. */
export const DISPATCH_BATCH = 100;

/** A failed delivery is retried this many times before it is dead. */
export const DELIVER_RETRY_LIMIT = 8;

/** Delivered events are kept this long, then removed. Dead deliveries keep their event. */
export const RETENTION_DAYS = 7;

/** The longest error text stored with a delivery. */
export const MAX_ERROR_LENGTH = 2000;

export type EnqueueJobs = Pick<Jobs, "enqueue">;

/** Records `event` in the caller's transaction and wakes the dispatcher. Returns the event id. */
export async function emitEvent(
	tx: Transaction,
	event: OutboxEventInput,
	jobs: EnqueueJobs,
): Promise<string> {
	if (!OUTBOX_NAME_PATTERN.test(event.name)) {
		throw new Error(`Invalid outbox event name "${event.name}"`);
	}
	const [row] = await tx
		.insert(eventOutbox)
		.values({ name: event.name, payload: event.payload })
		.returning({ id: eventOutbox.id });
	await jobs.enqueue(DISPATCH_JOB, {}, { tx, singletonKey: DISPATCH_KEY });
	return row!.id;
}

/**
 * Moves an event that a plugin committed in its own schema into the core outbox, under the event's
 * own id. Relaying an id that is already here does nothing, so a relay that runs twice, or again
 * after a crash, records the event once. Returns whether the event was new.
 */
export async function relayEvent(
	tx: Transaction,
	event: OutboxEventInput & { id: string },
	jobs: EnqueueJobs,
): Promise<boolean> {
	if (!OUTBOX_NAME_PATTERN.test(event.name)) {
		throw new Error(`Invalid outbox event name "${event.name}"`);
	}
	const rows = await tx
		.insert(eventOutbox)
		.values({ id: event.id, name: event.name, payload: event.payload })
		.onConflictDoNothing({ target: eventOutbox.id })
		.returning({ id: eventOutbox.id });
	if (rows.length === 0) return false;
	await jobs.enqueue(DISPATCH_JOB, {}, { tx, singletonKey: DISPATCH_KEY });
	return true;
}

export type DispatchDeps = {
	database: Database;
	handlers: HandlerRegistry;
	jobs: EnqueueJobs;
	clock: () => Temporal.Instant;
};

/** Fans every undispatched event out to its handlers. Returns the number of events dispatched. */
export async function dispatchEvents({
	database,
	handlers,
	jobs,
	clock,
}: DispatchDeps): Promise<number> {
	let dispatched = 0;
	for (;;) {
		const claimed = await database.transaction(async (tx) => {
			// FOR UPDATE SKIP LOCKED is not expressible with db.query; instances share the backlog.
			const events = await tx
				.select({ id: eventOutbox.id, name: eventOutbox.name })
				.from(eventOutbox)
				.where(isNull(eventOutbox.dispatchedAt))
				.orderBy(asc(eventOutbox.id))
				.limit(DISPATCH_BATCH)
				.for("update", { skipLocked: true });
			for (const event of events) {
				const targets = handlers.forEvent(event.name);
				if (targets.length === 0) continue;
				const deliveries = await tx
					.insert(outboxDelivery)
					.values(
						targets.map((handler) => ({
							eventId: event.id,
							handler: handler.name,
						})),
					)
					.returning({ id: outboxDelivery.id });
				for (const delivery of deliveries) {
					await jobs.enqueue(
						DELIVER_JOB,
						{ deliveryId: delivery.id },
						{ tx, singletonKey: delivery.id },
					);
				}
			}
			if (events.length > 0) {
				await tx
					.update(eventOutbox)
					.set({ dispatchedAt: clock() })
					.where(
						inArray(
							eventOutbox.id,
							events.map((event) => event.id),
						),
					);
			}
			return events.length;
		});
		dispatched += claimed;
		if (claimed < DISPATCH_BATCH) return dispatched;
	}
}

export type DeliverDeps = {
	database: Database;
	handlers: HandlerRegistry;
	clock: () => Temporal.Instant;
};

/**
 * Runs the handler of a delivery. A delivery that is already delivered (or dead, or gone) is
 * skipped, so a repeated job does not repeat the effect. A failure is recorded, and rethrown so
 * the job queue retries; `final` marks the last attempt, after which the delivery is `dead`.
 */
export async function deliverEvent(
	{ database, handlers, clock }: DeliverDeps,
	deliveryId: string,
	run: { attempt: number; final: boolean },
): Promise<void> {
	const delivery = await database.query.outboxDelivery.findFirst({
		where: { id: deliveryId },
		with: { event: true },
	});
	if (!delivery || delivery.state !== "pending") return;
	const { event } = delivery;
	try {
		const handler = handlers.get(delivery.handler);
		if (!handler) {
			throw new Error(`No outbox handler "${delivery.handler}" is registered`);
		}
		await handler.handle(
			{
				id: event.id,
				name: event.name,
				payload: event.payload,
				createdAt: event.createdAt,
			},
			{ attempt: run.attempt },
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await database
			.update(outboxDelivery)
			.set({
				state: run.final ? "dead" : "pending",
				attempts: delivery.attempts + 1,
				lastError: message.slice(0, MAX_ERROR_LENGTH),
				updatedAt: clock(),
			})
			.where(eq(outboxDelivery.id, deliveryId));
		throw error;
	}
	const now = clock();
	await database
		.update(outboxDelivery)
		.set({
			state: "delivered",
			deliveredAt: now,
			updatedAt: now,
			lastError: null,
		})
		.where(eq(outboxDelivery.id, deliveryId));
}

/**
 * Puts a dead delivery back to `pending` and enqueues its job, in one transaction. Returns false
 * when the delivery is not dead (unknown, delivered, or already pending).
 */
export async function redeliverDead(
	database: Database,
	jobs: EnqueueJobs,
	clock: () => Temporal.Instant,
	deliveryId: string,
): Promise<boolean> {
	return database.transaction(async (tx) => {
		const [revived] = await tx
			.update(outboxDelivery)
			.set({ state: "pending", updatedAt: clock() })
			.where(
				and(
					eq(outboxDelivery.id, deliveryId),
					eq(outboxDelivery.state, "dead"),
				),
			)
			.returning({ id: outboxDelivery.id });
		if (!revived) return false;
		await jobs.enqueue(
			DELIVER_JOB,
			{ deliveryId },
			{ tx, singletonKey: deliveryId },
		);
		return true;
	});
}

/** The deliveries that failed for good, newest first. */
export async function listDeadDeliveries(
	database: Database,
	limit = 100,
): Promise<DeadDelivery[]> {
	const rows = await database.query.outboxDelivery.findMany({
		where: { state: "dead" },
		with: { event: true },
		orderBy: { updatedAt: "desc" },
		limit,
	});
	return rows.map((row) => ({
		id: row.id,
		eventId: row.eventId,
		eventName: row.event.name,
		handler: row.handler,
		attempts: row.attempts,
		lastError: row.lastError,
		updatedAt: row.updatedAt,
	}));
}

/**
 * Deletes events that were dispatched more than `RETENTION_DAYS` ago and have no delivery that
 * is not delivered (their deliveries go with them). Returns the number of events removed.
 */
export async function cleanupOutbox(
	database: Database,
	clock: () => Temporal.Instant,
): Promise<number> {
	const cutoff = clock().subtract({ hours: RETENTION_DAYS * 24 });
	const open = database
		.select({ id: outboxDelivery.eventId })
		.from(outboxDelivery)
		.where(ne(outboxDelivery.state, "delivered"));
	const removed = await database
		.delete(eventOutbox)
		.where(
			and(
				isNotNull(eventOutbox.dispatchedAt),
				lt(eventOutbox.dispatchedAt, cutoff),
				// An event with an open delivery stays.
				notInArray(eventOutbox.id, open),
			),
		)
		.returning({ id: eventOutbox.id });
	return removed.length;
}
