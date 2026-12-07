/*
 * The outbox's name format and the input `emit` takes: the vocabulary that registrations and the
 * outbox share. Delivery is at least once, so a handler is idempotent or deduplicates on the event id.
 */

/**
 * The shape of an event or handler name: `<namespace>:<name>`, e.g. `core:user.created`, optionally
 * followed by `/<event>` for a plugin's event, e.g. `builtin:todos/task-done` (webhooks subscribe to
 * that form).
 */
export const OUTBOX_NAME_PATTERN =
	/^[a-z][a-z0-9-]*:[a-z][a-z0-9.-]*(\/[a-z][a-z0-9.-]*)?$/;

/** What `emit` takes: an event name and its JSON payload. */
export type OutboxEventInput = {
	name: string;
	payload: unknown;
};
