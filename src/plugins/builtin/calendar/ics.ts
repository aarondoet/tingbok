/*
 * The iCalendar text of events (RFC 5545), written by `ical-generator`: one VEVENT each, and one more for every changed
 * date of a series. Timed events are written as UTC instants, derived from their wall-clock values in the zone given. A
 * timed series has wall-clock times with its zone instead, because its dates keep their time of day when the clocks
 * change. All-day events are `VALUE=DATE`. The text is deterministic: the stamp is the caller's, so an unchanged event has
 * the same text (and the same hash).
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
import { formatRule, parseRule } from "@tingbok/plugin-sdk/recurrence";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { AttendeeReply, CalendarAttendee } from "./types.ts";
import { instantOf, type WallClock } from "./values.ts";
import { compactTime, timezoneText } from "./zone.ts";

const PARTSTAT: Record<AttendeeReply, ICalAttendeeStatus> = {
	accepted: ICalAttendeeStatus.ACCEPTED,
	declined: ICalAttendeeStatus.DECLINED,
	tentative: ICalAttendeeStatus.TENTATIVE,
};

export type IcsStatus = "CONFIRMED" | "TENTATIVE" | "CANCELLED";

/** What an event says of one date. */
export interface IcsDetails {
	title: string;
	start: WallClock;
	end?: WallClock;
	description?: string;
	location?: string;
	url?: string;
	status: IcsStatus;
	/** Reminders (`VALARM`), in minutes before the start. */
	reminders?: readonly number[];
}

export interface IcsEvent extends IcsDetails {
	uid: string;
	/** `DTSTAMP`: when this version of the event was written. */
	stamp: Temporal.Instant;
	/** For a series, whose first date is `start`: the rule, and the dates that are left out or say something else. */
	recurrence?: {
		rule: string;
		exceptions: readonly { at: WallClock; event?: IcsDetails }[];
	};
	/** Counts the changes of the event (`SEQUENCE`). */
	sequence?: number;
	attendees?: readonly CalendarAttendee[];
}

/** One event of a calendar text, with the zone its wall-clock times are in. */
export interface IcsEntry {
	event: IcsEvent;
	zone: string;
}

/** The start and end of an event as the library takes them: dates, wall-clock times with their zone, or instants. */
function timesOf(
	event: IcsDetails,
	zone: string,
	zoned: boolean,
): Pick<ICalEventData, "start" | "end" | "allDay" | "timezone"> {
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
	const valueOf = (value: Temporal.PlainDateTime) =>
		zoned ? value.toZonedDateTime(zone) : instantOf(value, zone);
	return {
		...(zoned ? { timezone: zone } : {}),
		start: valueOf(event.start),
		...(event.end === undefined ? {} : { end: valueOf(event.end) }),
	};
}

/** The rule of a series and the dates it leaves out, as lines of the text. */
function repeatOf(
	{ start, recurrence }: IcsEvent & Pick<Required<IcsEvent>, "recurrence">,
	zone: string,
): string {
	const parts = parseRule(recurrence.rule);
	const timed = start instanceof Temporal.PlainDateTime;
	// The end of a timed series is an instant (UTC) in the format; the rule means the whole day.
	const until =
		timed && parts.until !== null
			? `;UNTIL=${compactTime(
					instantOf(parts.until.toPlainDateTime("23:59:59"), zone)
						.toZonedDateTimeISO("UTC")
						.toPlainDateTime(),
				)}Z`
			: undefined;
	const rule =
		until === undefined
			? recurrence.rule
			: `${formatRule({ ...parts, until: null })}${until}`;
	const out = recurrence.exceptions.flatMap(({ at, event }) =>
		event === undefined ? [at] : [],
	);
	return [
		`RRULE:${rule}`,
		...out.map((at) => `EXDATE${dateText(at, zone)}`),
	].join("\r\n");
}

/** A date of a series as the value of a property that names it. */
function dateText(at: WallClock, zone: string): string {
	if (at instanceof Temporal.PlainDate) {
		return `;VALUE=DATE:${at.toString().replaceAll("-", "")}`;
	}
	return zone === "UTC"
		? `:${compactTime(at)}Z`
		: `;TZID=${zone}:${compactTime(at)}`;
}

/** The zones that timed series name, each with the first and the last start in it. */
function zonesOf(
	entries: readonly IcsEntry[],
): Map<string, { first: Temporal.Instant; last: Temporal.Instant }> {
	const zones = new Map<
		string,
		{ first: Temporal.Instant; last: Temporal.Instant }
	>();
	for (const { event, zone } of entries) {
		if (
			event.recurrence === undefined ||
			event.start instanceof Temporal.PlainDate
		) {
			continue;
		}
		const start = instantOf(event.start, zone);
		const { first, last } = zones.get(zone) ?? { first: start, last: start };
		zones.set(zone, {
			first: Temporal.Instant.compare(start, first) < 0 ? start : first,
			last: Temporal.Instant.compare(start, last) > 0 ? start : last,
		});
	}
	return zones;
}

/** The complete calendar text (CRLF line endings) of one event, with its timed values in `zone`. */
export function buildICS(entries: readonly IcsEntry[]): string {
	const calendar = ical({
		prodId: { company: "Tingbok", product: "Calendar", language: "EN" },
	});
	const zones = zonesOf(entries);
	calendar.timezone({
		// Without a name of its own the calendar leaves every other event in UTC.
		name: null,
		generator: (zone) => {
			const { first, last } = zones.get(zone)!;
			return timezoneText(zone, first, last);
		},
	});
	for (const { event, zone } of entries) {
		const { recurrence } = event;
		const zoned = recurrence !== undefined;
		const write = (details: IcsDetails, rest: Partial<ICalEventData>) => {
			calendar.createEvent({
				id: event.uid,
				stamp: event.stamp,
				summary: details.title,
				status: details.status as ICalEventStatus,
				...timesOf(details, zone, zoned),
				...rest,
				...(details.description ? { description: details.description } : {}),
				...(details.location ? { location: details.location } : {}),
				...(details.url ? { url: details.url } : {}),
				alarms: (details.reminders ?? []).map((minutes) => ({
					type: ICalAlarmType.display,
					triggerBefore: minutes * 60,
					description: details.title,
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
		};
		if (recurrence === undefined) {
			write(event, {});
			continue;
		}
		write(event, { repeating: repeatOf({ ...event, recurrence }, zone) });
		for (const { at, event: changed } of recurrence.exceptions) {
			if (changed === undefined) continue;
			write(
				// A cancelled series has no date left that takes place.
				event.status === "CANCELLED"
					? { ...changed, status: "CANCELLED" }
					: changed,
				{
					recurrenceId:
						at instanceof Temporal.PlainDate ? at : at.toZonedDateTime(zone),
				},
			);
		}
	}
	// The library ends the text at END:VCALENDAR; RFC 5545 ends every content line with CRLF.
	return `${calendar.toString()}\r\n`;
}

/** The complete calendar text of one event, or of one series with its changed dates, as a CalDAV object holds it. */
export function buildIcs(event: IcsEvent, zone: string): string {
	return buildICS([{ event, zone }]);
}
