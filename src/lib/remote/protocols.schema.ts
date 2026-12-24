/*
 * The protocol forms (P6-4). The client imports these schemas for `form.preflight`, so they hold only
 * Valibot schemas and types: no server imports. Form fields arrive as strings; each schema transforms
 * them into the values the server uses.
 */
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";
import { Temporal } from "#lib/time/temporal.ts";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whether a text is a real calendar date written `YYYY-MM-DD`. */
function isCalendarDate(text: string): boolean {
	if (!DATE.test(text)) return false;
	try {
		Temporal.PlainDate.from(text);
		return true;
	} catch {
		return false;
	}
}

/** The form of a new protocol: its meeting type, its date and whether the meeting starts now. */
export const CreateProtocol = v.object({
	typeId: v.pipe(v.string(), v.uuid()),
	date: v.pipe(
		v.string(),
		v.trim(),
		v.check(isCalendarDate, () => m.protocols_error_date()),
		v.transform((text) => Temporal.PlainDate.from(text)),
	),
	startNow: v.optional(v.boolean(), false),
});
export type CreateProtocol = v.InferOutput<typeof CreateProtocol>;

/** A header action on a protocol (start, compile, reopen): the protocol and the version the page showed. */
export const ProtocolAction = v.object({
	protocolId: v.pipe(v.string(), v.uuid()),
	version: v.optional(
		v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1)),
	),
});
export type ProtocolAction = v.InferOutput<typeof ProtocolAction>;

/** Deleting a protocol: `confirmed` is "yes" once the user has confirmed, in the dialog or on the confirmation page. */
export const DeleteProtocol = v.object({
	...ProtocolAction.entries,
	confirmed: v.optional(v.picklist(["yes", "no"]), "no"),
});
export type DeleteProtocol = v.InferOutput<typeof DeleteProtocol>;
