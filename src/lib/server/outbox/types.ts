/**
 * The outbox's public types (SPEC §3.6 A3, ADR 0030). Delivery is at least once: a handler is
 * idempotent, or deduplicates on `event.id`.
 */
import type { Temporal } from "#lib/time/temporal.ts";
import {
	type OutboxEventInput,
	OUTBOX_NAME_PATTERN,
} from "@tingbok/plugin-sdk/runtime";

export { OUTBOX_NAME_PATTERN };
export type { OutboxEventInput };

/** What a handler receives. */
export type OutboxEvent = {
	/** Stable across redeliveries: the key for deduplication. */
	id: string;
	name: string;
	payload: unknown;
	createdAt: Temporal.Instant;
};

/** What a handler learns about the attempt it is serving. */
export type OutboxAttempt = {
	/** 0 for the first attempt of a job; counts retries of the current job. */
	attempt: number;
};

export type OutboxHandler = {
	/** Unique handler name, `<namespace>:<name>`. It keys the delivery, so never rename it. */
	name: string;
	/** The event names this handler receives. */
	events: readonly string[];
	/** Throwing fails the attempt; the job's retry policy decides what follows. Must be idempotent. */
	handle: (event: OutboxEvent, attempt: OutboxAttempt) => Promise<void>;
};

/** A delivery that failed after its last retry. */
export type DeadDelivery = {
	id: string;
	eventId: string;
	eventName: string;
	handler: string;
	attempts: number;
	lastError: string | null;
	updatedAt: Temporal.Instant;
};
