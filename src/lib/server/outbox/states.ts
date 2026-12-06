/**
 * The states of an `outbox_delivery` row. `pending`: waiting for its job, or being retried.
 * `delivered`: the handler succeeded (final). `dead`: the handler failed after its last retry; an
 * administrator may redeliver it.
 */
export const OUTBOX_DELIVERY_STATES = ["pending", "delivered", "dead"] as const;

export type OutboxDeliveryState = (typeof OUTBOX_DELIVERY_STATES)[number];
