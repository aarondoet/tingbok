/*
 * The webhook remote functions: the endpoint list and the event choices, creating, changing, rotating
 * and deleting an endpoint, its delivery log and redelivery. All need `core:webhook.manage`. Each
 * service call runs in its own transaction, with its audit entry (`webhooks/endpoints.ts`).
 */
import { invalid, type RequestEvent } from "@sveltejs/kit";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db } from "#lib/server/db/index.ts";
import { remoteForm, remoteQuery } from "#lib/server/remote-functions.ts";
import {
	createEndpoint,
	deleteEndpoint,
	type EndpointDeps,
	type EndpointInput,
	listDeliveries,
	listEndpoints,
	redeliver,
	rotateSecret,
	updateEndpoint,
} from "#lib/server/webhooks/endpoints.ts";
import { knownEventTypes } from "#lib/server/webhooks/events.ts";
import { webhookDeps } from "#lib/server/webhooks/deps.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	DeliveryRef,
	EndpointEditForm,
	EndpointForm,
	EndpointRef,
} from "./webhooks.schema.ts";
import { formRefusalOf } from "./webhooks.refusals.ts";

/** The services' dependencies for the request: the instance's settings, the queue and the actor. */
function depsOf(
	event: RequestEvent,
): EndpointDeps & ReturnType<typeof webhookDeps> {
	return {
		...webhookDeps(),
		database: db(),
		clock: () => Temporal.Now.instant(),
		userId: event.locals.user!.id,
		request: auditRequestOf(event),
	};
}

/** The endpoint form's values for the services. */
function inputOf(form: {
	url: string;
	events: string[];
	enabled: boolean;
}): EndpointInput {
	return { url: form.url, events: form.events, enabled: form.enabled };
}

/**
 * Shows a refusal of the URL or the events as a field error. A refusal of the services that is not a
 * form problem (a missing endpoint) is raised as it is.
 */
function refuse(
	error: unknown,
	issue: { url(message: string): unknown; events(message: string): unknown },
): never {
	const refusal = formRefusalOf(error);
	if (refusal === undefined) throw error;
	invalid(
		(refusal.field === "events"
			? issue.events(refusal.message)
			: issue.url(refusal.message)) as never,
	);
}

/** Every endpoint, newest first, with its pending and dead delivery counts. */
export const webhookEndpoints = remoteQuery(
	{ permission: "core:webhook.manage" },
	() => listEndpoints(db()),
);

/** The events an endpoint may subscribe to, for the form's checkboxes. */
export const webhookEventChoices = remoteQuery(
	{ permission: "core:webhook.manage" },
	() => knownEventTypes(),
);

/** The newest deliveries of an endpoint (the log), with their states. */
export const webhookDeliveries = remoteQuery(
	EndpointRef,
	{ permission: "core:webhook.manage" },
	(input) => listDeliveries(db(), input.endpointId),
);

/** Creates an endpoint. The result carries its secret, which the page shows once. */
export const createWebhook = remoteForm(
	EndpointForm,
	{ permission: "core:webhook.manage", write: false },
	async (input, { event }, issue) => {
		try {
			return await createEndpoint(depsOf(event), inputOf(input));
		} catch (error) {
			refuse(error, issue);
		}
	},
);

/** Changes an endpoint's URL, events and switch. */
export const updateWebhook = remoteForm(
	EndpointEditForm,
	{ permission: "core:webhook.manage", write: false },
	async (input, { event }, issue) => {
		try {
			await updateEndpoint(depsOf(event), input.endpointId, inputOf(input));
			return { saved: true };
		} catch (error) {
			refuse(error, issue);
		}
	},
);

/** Replaces an endpoint's secret. The result carries the new secret, which the page shows once. */
export const rotateWebhookSecret = remoteForm(
	EndpointRef,
	{ permission: "core:webhook.manage", write: false },
	(input, { event }) => rotateSecret(depsOf(event), input.endpointId),
);

/** Deletes an endpoint and its log. The page confirms first. */
export const deleteWebhook = remoteForm(
	EndpointRef,
	{ permission: "core:webhook.manage", write: false },
	(input, { event }) => deleteEndpoint(depsOf(event), input.endpointId),
);

/** Queues a delivery of an endpoint again. Returns false when it is already pending. */
export const redeliverWebhook = remoteForm(
	DeliveryRef,
	{ permission: "core:webhook.manage", write: false },
	async (input, { event }) => ({
		queued: await redeliver(depsOf(event), input.endpointId, input.deliveryId),
	}),
);
