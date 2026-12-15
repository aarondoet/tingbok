/*
 * The webhook remote functions: the endpoint list and the event choices, creating, changing, rotating
 * and deleting an endpoint, its delivery log and redelivery. All need `core:webhook.manage`. Each
 * service call runs in its own transaction, with its audit entry (`webhooks/endpoints.ts`).
 */
import { invalid, type RequestEvent } from "@sveltejs/kit";
import { m } from "#lib/i18n/generated/messages.js";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db } from "#lib/server/db/index.ts";
import { remoteForm, remoteQuery } from "#lib/server/remote-functions.ts";
import { WebhookTargetError } from "#lib/server/http/webhook-target.ts";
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
	WebhookEndpointError,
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

/** The message of each refusal the endpoint forms can show. */
const refusalMessages = {
	"not-a-url": () => m.webhooks_error_not_a_url(),
	"not-https": () => m.webhooks_error_not_https(),
	credentials: () => m.webhooks_error_credentials(),
	"no-host": () => m.webhooks_error_no_host(),
	"private-address": () => m.webhooks_error_private_address(),
	unresolved: () => m.webhooks_error_unresolved(),
	"no-events": () => m.webhooks_error_no_events(),
	"unknown-event": () => m.webhooks_error_unknown_event(),
} as const;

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
	if (
		error instanceof WebhookTargetError ||
		error instanceof WebhookEndpointError
	) {
		const message =
			refusalMessages[error.problem as keyof typeof refusalMessages]?.();
		if (message !== undefined && error.problem === "no-events") {
			invalid(issue.events(message) as never);
		}
		if (message !== undefined && error.problem === "unknown-event") {
			invalid(issue.events(message) as never);
		}
		if (message !== undefined) invalid(issue.url(message) as never);
	}
	throw error;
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
