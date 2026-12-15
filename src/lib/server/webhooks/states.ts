/*
 * The states of a webhook delivery (one endpoint, one event). `pending` waits for its job, `delivered`
 * got a 2xx answer, `dead` failed after the last retry, `vetoed` was refused by a `webhook.dispatch`
 * hook (never retried).
 */
export const WEBHOOK_DELIVERY_STATES = [
	"pending",
	"delivered",
	"dead",
	"vetoed",
] as const;

export type WebhookDeliveryState = (typeof WEBHOOK_DELIVERY_STATES)[number];
