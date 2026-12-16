/*
 * Reads the events of a pulled calendar object (RFC 5545 `VEVENT`s, with `ical.js`) and expands their recurrences
 * for a range. Occurrences are computed on wall-clock values, as the rule states them: a weekly 09:00 event stays at
 * 09:00 wall-clock time across a DST change, and only the instants move. An occurrence's instant is derived with the
 * event's zone (its `TZID`, `UTC` for a `Z` time, or the fallback zone the caller resolves for a floating time).
 *
 * An all-day event's end is its last day (inclusive), as the app's own events hold it; the server's `DTEND` is
 * exclusive and is converted on the way in.
 */
import ICAL from "ical.js";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { instantOf, type WallClock } from "./values.ts";

/** The most occurrences one master event expands to for a query (a guard against unbounded rules). */
export const MAX_OCCURRENCES = 2000;

/** One `VEVENT` of an object, as the mirror stores it. */
export interface ParsedEvent {
	uid: string;
	/** `""` for the master event, otherwise the wall-clock text of the occurrence it overrides. */
	recurrenceKey: string;
	summary: string;
	location?: string;
	status: "confirmed" | "tentative" | "cancelled";
	allDay: boolean;
	startWall: string;
	/** The last day (all-day) or the end time, inclusive of the event. */
	endWall?: string;
	/** The zone of the wall-clock values, when the event names one (`UTC` for a `Z` time). */
	tzid?: string;
	/** Whether the event has a recurrence rule. */
	recurs: boolean;
}

/** One occurrence of a master event: its wall-clock start and end. */
export interface Occurrence {
	startWall: string;
	endWall?: string;
}

const pad = (value: number, width: number) =>
	String(value).padStart(width, "0");

/** The wall-clock text of an ICAL time: a date, or a date and a time without an offset. */
function wallOf(time: ICAL.Time): string {
	const date = `${pad(time.year, 4)}-${pad(time.month, 2)}-${pad(time.day, 2)}`;
	if (time.isDate) return date;
	return `${date}T${pad(time.hour, 2)}:${pad(time.minute, 2)}:${pad(time.second, 2)}`;
}

/** The zone a property's time names: its `TZID`, `UTC` for a `Z` time, or none for a floating time. */
function zoneOf(
	time: ICAL.Time,
	prop: ICAL.Property | null,
): string | undefined {
	if (time.isDate) return undefined;
	if (time.zone === ICAL.Timezone.utcTimezone) return "UTC";
	const tzid = prop?.getParameter("tzid");
	return typeof tzid === "string" ? tzid : undefined;
}

/** The wall-clock value of a text: a date for a date text, a date and time otherwise. */
export function parseWall(text: string): WallClock {
	return text.includes("T")
		? Temporal.PlainDateTime.from(text)
		: Temporal.PlainDate.from(text);
}

/** The status of a `VEVENT` in the calendar's vocabulary. */
function statusOf(value: unknown): ParsedEvent["status"] {
	const text = String(value ?? "").toUpperCase();
	if (text === "TENTATIVE") return "tentative";
	if (text === "CANCELLED") return "cancelled";
	return "confirmed";
}

/** The `DTEND` of an event as the app holds it: an all-day end moves back to the last day it covers. */
function endOf(end: ICAL.Time | null, allDay: boolean): string | undefined {
	if (end === null) return undefined;
	if (!allDay) return wallOf(end);
	return Temporal.PlainDate.from(wallOf(end)).subtract({ days: 1 }).toString();
}

/**
 * The events of one calendar object: the master event first, then each overridden occurrence (`RECURRENCE-ID`).
 * Throws a `RangeError` for an event without a start.
 */
export function parseObject(text: string): ParsedEvent[] {
	const root = new ICAL.Component(ICAL.parse(text));
	const parsed = root.getAllSubcomponents("vevent").map((component) => {
		const start = component.getFirstPropertyValue(
			"dtstart",
		) as ICAL.Time | null;
		if (start === null) throw new RangeError("An event has no DTSTART");
		const recurrence = component.getFirstPropertyValue(
			"recurrence-id",
		) as ICAL.Time | null;
		const location = component.getFirstPropertyValue("location");
		const tzid = zoneOf(start, component.getFirstProperty("dtstart"));
		const endTime = component.getFirstPropertyValue(
			"dtend",
		) as ICAL.Time | null;
		const endWall = endOf(endTime, start.isDate);
		return {
			uid: String(component.getFirstPropertyValue("uid") ?? ""),
			recurrenceKey: recurrence === null ? "" : wallOf(recurrence),
			summary: String(component.getFirstPropertyValue("summary") ?? ""),
			...(typeof location === "string" && location !== "" ? { location } : {}),
			status: statusOf(component.getFirstPropertyValue("status")),
			allDay: start.isDate,
			startWall: wallOf(start),
			...(endWall === undefined ? {} : { endWall }),
			...(tzid === undefined ? {} : { tzid }),
			recurs: component.getFirstProperty("rrule") !== null,
		};
	});
	// The master first, so that an override never precedes the event it overrides.
	return [
		...parsed.filter((event) => event.recurrenceKey === ""),
		...parsed.filter((event) => event.recurrenceKey !== ""),
	];
}

/** The duration of a master event (zero without an end), as Temporal computes it from its wall-clock values. */
function durationOf(event: ParsedEvent): Temporal.Duration {
	if (event.endWall === undefined)
		return Temporal.Duration.from({ seconds: 0 });
	const start = parseWall(event.startWall);
	const end = parseWall(event.endWall);
	if (
		start instanceof Temporal.PlainDate &&
		end instanceof Temporal.PlainDate
	) {
		return start.until(end);
	}
	return (start as Temporal.PlainDateTime).until(
		end as Temporal.PlainDateTime,
		{
			largestUnit: "hour",
		},
	);
}

/**
 * The occurrences of a master event that start on or before `untilDate` (`YYYY-MM-DD`), in start order. The
 * first is the event itself. An occurrence that `EXDATE` removes is left out; an occurrence an override replaces is
 * left to the override's own row (the caller drops it). A non-recurring event, or an override, is its own occurrence.
 */
export function occurrencesOf(
	ical: string,
	event: ParsedEvent,
	untilDate: string,
): Occurrence[] {
	const single: Occurrence = {
		startWall: event.startWall,
		...(event.endWall === undefined ? {} : { endWall: event.endWall }),
	};
	if (event.recurrenceKey !== "" || !event.recurs) return [single];
	const root = new ICAL.Component(ICAL.parse(ical));
	const master = root
		.getAllSubcomponents("vevent")
		.find((component) => component.getFirstProperty("recurrence-id") === null);
	if (master === undefined) return [];
	const start = master.getFirstPropertyValue("dtstart") as ICAL.Time;
	// The rule runs on the wall-clock values, so the start is taken as a floating time.
	const floating = ICAL.Time.fromData({
		year: start.year,
		month: start.month,
		day: start.day,
		hour: start.hour,
		minute: start.minute,
		second: start.second,
		isDate: start.isDate,
	});
	const expansion = new ICAL.RecurExpansion({
		component: master,
		dtstart: floating,
	});
	const duration = durationOf(event);
	const out: Occurrence[] = [];
	for (
		let time = expansion.next();
		time && out.length < MAX_OCCURRENCES;
		time = expansion.next()
	) {
		const startWall = wallOf(time);
		if (startWall.slice(0, 10) > untilDate) break;
		const endWall =
			event.endWall === undefined
				? undefined
				: parseWall(startWall).add(duration).toString();
		out.push({
			startWall,
			...(endWall === undefined ? {} : { endWall }),
		});
	}
	return out;
}

/** The zone a name names, or the fallback when the name is not a zone this runtime knows. */
export function knownZone(name: string, fallback: string): string {
	try {
		new Temporal.ZonedDateTime(0n, name);
		return name;
	} catch {
		return fallback;
	}
}

/**
 * The instant range of an occurrence: a timed event runs from its start to its end in its zone (a floating time
 * takes `fallbackZone`); an all-day event covers whole days, from midnight of its first day to midnight after its
 * last one, in `fallbackZone` unless it names one.
 */
export function rangeOf(
	occurrence: Occurrence,
	event: { allDay: boolean; tzid?: string },
	fallbackZone: string,
): { start: Temporal.Instant; end: Temporal.Instant } {
	const zone = knownZone(event.tzid ?? fallbackZone, fallbackZone);
	if (event.allDay) {
		const first = Temporal.PlainDate.from(occurrence.startWall);
		const last =
			occurrence.endWall === undefined
				? first
				: Temporal.PlainDate.from(occurrence.endWall);
		return {
			start: first.toZonedDateTime({ timeZone: zone }).toInstant(),
			end: last
				.add({ days: 1 })
				.toZonedDateTime({ timeZone: zone })
				.toInstant(),
		};
	}
	const start = instantOf(
		Temporal.PlainDateTime.from(occurrence.startWall),
		zone,
	);
	const end =
		occurrence.endWall === undefined
			? start
			: instantOf(Temporal.PlainDateTime.from(occurrence.endWall), zone);
	return { start, end };
}
