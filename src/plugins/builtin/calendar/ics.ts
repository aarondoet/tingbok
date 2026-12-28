/*
 * The iCalendar text of one event (RFC 5545): one VEVENT in one VCALENDAR, written by `ical-generator`. Timed
 * events are written as UTC instants, derived from their wall-clock values in the zone given; all-day events
 * are `VALUE=DATE`. The text is deterministic: the stamp is the caller's, so an unchanged event has the same
 * text (and the same hash).
 *
 * An all-day `end` is the last day of the event (inclusive), written as the exclusive `DTEND` the format
 * wants. A timed event without an end has no `DTEND`.
 */
import ical, {
	ICalAlarmType,
	type ICalAttendeeScheduleAgent,
	ICalAttendeeStatus,
	ICalEventStatus,
	type ICalEventData,
} from "ical-generator";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { AttendeeReply, CalendarAttendee } from "./types.ts";
import { instantOf, type WallClock } from "./values.ts";

const PARTSTAT: Record<AttendeeReply, ICalAttendeeStatus> = {
	accepted: ICalAttendeeStatus.ACCEPTED,
	declined: ICalAttendeeStatus.DECLINED,
	tentative: ICalAttendeeStatus.TENTATIVE,
};

export type IcsStatus = "CONFIRMED" | "TENTATIVE" | "CANCELLED";

export interface IcsEvent {
	uid: string;
	/** `DTSTAMP`: when this version of the event was written. */
	stamp: Temporal.Instant;
	title: string;
	start: WallClock;
	end?: WallClock;
	description?: string;
	location?: string;
	url?: string;
	status: IcsStatus;
	/** Reminders (`VALARM`), in minutes before the start. */
	reminders?: readonly number[];
	/** Counts the changes of the event (`SEQUENCE`). */
	sequence?: number;
	attendees?: readonly CalendarAttendee[];
}

/** One event of a calendar text, with the zone its wall-clock times are in. */
export interface IcsEntry {
	event: IcsEvent;
	zone: string;
}

/** The start and end of an event as the library takes them: instants for timed events, dates for all-day ones. */
function timesOf(
	event: IcsEvent,
	zone: string,
): Pick<ICalEventData, "start" | "end" | "allDay"> {
	if (event.start instanceof Temporal.PlainDate) {
		if (event.end !== undefined && !(event.end instanceof Temporal.PlainDate)) {
			throw new RangeError("An all-day event ends on a date");
		}
		return {
			allDay: true,
			start: event.start,
			// The format's DTEND is exclusive; the event's end is its last day.
			...(event.end === undefined ? {} : { end: event.end.add({ days: 1 }) }),
		};
	}
	if (
		event.end !== undefined &&
		!(event.end instanceof Temporal.PlainDateTime)
	) {
		throw new RangeError("A timed event ends at a time");
	}
	return {
		start: instantOf(event.start, zone),
		...(event.end === undefined ? {} : { end: instantOf(event.end, zone) }),
	};
}

/** The complete calendar text (CRLF line endings) of one event, with its timed values in `zone`. */
export function buildICS(entries: readonly IcsEntry[]): string {
	const calendar = ical({
		prodId: { company: "Tingbok", product: "Calendar", language: "EN" },
	});
	for (const { event, zone } of entries) {
		calendar.createEvent({
			id: event.uid,
			stamp: event.stamp,
			summary: event.title,
			status: event.status as ICalEventStatus,
			...timesOf(event, zone),
			...(event.description ? { description: event.description } : {}),
			...(event.location ? { location: event.location } : {}),
			...(event.url ? { url: event.url } : {}),
			alarms: (event.reminders ?? []).map((minutes) => ({
				type: ICalAlarmType.display,
				triggerBefore: minutes * 60,
				description: event.title,
			})),
			...(event.sequence === undefined ? {} : { sequence: event.sequence }),
			// The format names attendees by address, but nobody is to see one: the address leads nowhere. The app
			// invites, so a calendar server is told to send nothing; without an organizer it has no reason to either.
			attendees: (event.attendees ?? []).map(({ id, name, reply }) => ({
				name,
				email: `${id}@attendee.invalid`,
				status:
					reply === undefined
						? ICalAttendeeStatus.NEEDSACTION
						: PARTSTAT[reply],
				// The library exports the type of these values, not the values.
				scheduleAgent: "NONE" as ICalAttendeeScheduleAgent,
			})),
		});
	}
	// The library ends the text at END:VCALENDAR; RFC 5545 ends every content line with CRLF.
	return `${calendar.toString()}\r\n`;
}

/** The complete calendar text of one event, as a CalDAV object holds it (one VEVENT). */
export function buildIcs(event: IcsEvent, zone: string): string {
	return buildICS([{ event, zone }]);
}
