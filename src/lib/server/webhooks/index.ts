/*
 * The webhook subsystem, as a stub until its delivery arrives (P9-6). Webhooks receive events through the
 * outbox like any handler: every event a plugin defines is subscribed to this handler when the
 * plugin registers it, and the handler acknowledges the event (a delivery row becomes `delivered`).
 * The delivery itself (endpoints, signing, retries, the delivery log) replaces the body of `handle`
 * and keeps the handler's name, which keys its delivery rows.
 */
import { logger } from "../log.ts";
import { outboxHandlers } from "../outbox/registry.ts";
import type { OutboxHandler } from "../outbox/types.ts";

/** The handler's name; it keys the delivery rows, so it never changes. */
export const WEBHOOK_HANDLER = "core:webhooks";

export const webhookStub: OutboxHandler = {
	name: WEBHOOK_HANDLER,
	events: [],
	handle: async (event) => {
		logger.debug(
			{ event: event.name, eventId: event.id },
			"Webhook stub received an event",
		);
	},
};

outboxHandlers.register(webhookStub);

/** Subscribes the webhook subsystem to an event name (`<ns>:<name>/<event>`, a plugin event). */
export function subscribeWebhooks(eventName: string): void {
	outboxHandlers.subscribe(WEBHOOK_HANDLER, eventName);
}
