/*
 * Changing an event that somebody created: only one date of a series, a date with all following ones (which makes two
 * series of one), or everything. The functions here only say what the stored events become; `own.ts` writes them.
 */
import { ActionAbort } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import {
	detailsOf,
	payloadOf,
	type StoredDetails,
	type StoredPayload,
	without,
} from "./payload.ts";
import {
	carryOver,
	continueAt,
	dateOf,
	endBefore,
	isEmpty,
	movedTo,
	withDate,
} from "./series.ts";
import type { CalendarEventPatch, CalendarEventScope } from "./types.ts";
import { wallClockText } from "./values.ts";

/** Which dates a change is about. `at` names the date by the start its rule gives; a whole event needs none. */
export interface Selection {
	scope: CalendarEventScope;
	at?: string | undefined;
}

/** What is left of an event: the part of a series that stays as it was, and the event the change is about. */
export interface Changed {
	kept?: StoredPayload;
	event: StoredPayload;
}

/** The scope as it applies: an event that does not repeat is changed as a whole. */
export function scopeOf(
	payload: StoredPayload,
	{ scope, at }: Selection,
): { scope: "all" } | { scope: "this" | "following"; at: string } {
	if (scope === "all" || payload.recurrence === undefined) {
		return { scope: "all" };
	}
	if (at === undefined || dateOf(payload, at) === undefined) {
		throw new ActionAbort(m.error_event_date);
	}
	return { scope, at };
}

/** The details after a change. A new start without an end keeps the length, unless whole days become times. */
function patched(details: StoredDetails, change: CalendarEventPatch) {
	const given = without(change, "recurrence", "attendees");
	const { start } = given;
	let base: StoredDetails = details;
	if (start !== undefined && !("end" in given)) {
		if (start instanceof Temporal.PlainDate === details.allDay) {
			base = movedTo(details, wallClockText(start));
		} else {
			base = without(details, "end");
		}
	}
	const { title, start: before, ...rest } = detailsOf(base);
	return {
		...rest,
		...given,
		title: given.title ?? title,
		start: start ?? before,
	};
}

/** A whole event after a change. The dates of a series that differ stay different, unless the change names them. */
function changedWhole(
	payload: StoredPayload,
	change: CalendarEventPatch,
): StoredPayload {
	const { recurrence: before, ...details } = payload;
	const recurrence =
		"recurrence" in change
			? change.recurrence
			: before && { rule: before.rule };
	const after = payloadOf({ ...patched(details, change), recurrence });
	return change.recurrence?.exceptions === undefined
		? carryOver(payload, after)
		: after;
}

/** The part of an event that a change is about, before the change. */
export function selected(
	payload: StoredPayload,
	selection: Selection,
): StoredPayload {
	const chosen = scopeOf(payload, selection);
	if (chosen.scope === "all") return payload;
	return chosen.scope === "this"
		? dateOf(payload, chosen.at)!
		: continueAt(payload, chosen.at);
}

/** The event after a change of the chosen dates. */
export function changedEvent(
	payload: StoredPayload,
	selection: Selection,
	change: CalendarEventPatch,
): Changed {
	const chosen = scopeOf(payload, selection);
	const part = selected(payload, selection);
	if (chosen.scope === "all") return { event: changedWhole(part, change) };
	if (chosen.scope === "this") {
		if ("recurrence" in change || change.attendees !== undefined) {
			throw new RangeError(
				"One date of a series has no repeat and no attendees of its own",
			);
		}
		const event = payloadOf(patched(part, change));
		return { event: withDate(payload, chosen.at, event) };
	}
	const kept = endBefore(payload, chosen.at);
	const event = changedWhole(kept === undefined ? payload : part, change);
	return { ...(kept === undefined ? {} : { kept }), event };
}

/** The event without the chosen dates; undefined when nothing is left of it. */
export function cancelledEvent(
	payload: StoredPayload,
	selection: Selection,
): StoredPayload | undefined {
	const chosen = scopeOf(payload, selection);
	if (chosen.scope === "all") return undefined;
	if (chosen.scope === "following") return endBefore(payload, chosen.at);
	const rest = withDate(payload, chosen.at, undefined);
	return isEmpty(rest) ? undefined : rest;
}
