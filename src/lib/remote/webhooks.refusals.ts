/*
 * The messages of the refusals the endpoint forms show: one per refusal of the target check and of
 * the endpoint services. Kept apart from the remote functions, which may export only remote functions.
 */
import { m } from "#lib/i18n/generated/messages.js";
import { OutboundTargetError } from "#lib/server/http/outbound-target.ts";
import {
	type EndpointProblem,
	WebhookEndpointError,
} from "#lib/server/webhooks/endpoints.ts";

/** The message of each refusal that is a form problem (`not-found` is not one). */
export const refusalMessages: Record<
	Exclude<EndpointProblem, "not-found">,
	() => string
> = {
	"not-a-url": () => m.webhooks_error_not_a_url(),
	"not-https": () => m.webhooks_error_not_https(),
	credentials: () => m.webhooks_error_credentials(),
	"private-address": () => m.webhooks_error_private_address(),
	unresolved: () => m.webhooks_error_unresolved(),
	"no-events": () => m.webhooks_error_no_events(),
	"unknown-event": () => m.webhooks_error_unknown_event(),
};

/** A refusal shown next to a form field: the field's name and the message. */
export type FormRefusal = { field: "url" | "events"; message: string };

/** The form field a refusal belongs to, or undefined for an error that is not a form problem. */
export function formRefusalOf(error: unknown): FormRefusal | undefined {
	if (!(
		error instanceof OutboundTargetError ||
		error instanceof WebhookEndpointError
	)) {
		return undefined;
	}
	if (error.problem === "not-found") return undefined;
	const events =
		error.problem === "no-events" || error.problem === "unknown-event";
	return {
		field: events ? "events" : "url",
		message: refusalMessages[error.problem](),
	};
}
