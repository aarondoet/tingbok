/*
 * Wall-clock values of events and the ISO text they are stored as. An event's start and end stay wall-clock
 * values (a `PlainDate` for an all-day event, a `PlainDateTime` otherwise); the instants are derived when an
 * event is written, with the time zone the caller's context resolves to.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";

/** A wall-clock value of an event. */
export type WallClock = Temporal.PlainDate | Temporal.PlainDateTime;

/** The text of a wall-clock value: `2026-12-12` or `2026-12-12T18:00:00`. */
export function wallClockText(value: WallClock): string {
	return value.toString();
}

/** The wall-clock value a text holds (the inverse of `wallClockText`). */
export function wallClockOf(text: string): WallClock {
	return text.includes("T")
		? Temporal.PlainDateTime.from(text)
		: Temporal.PlainDate.from(text);
}

/** The instant of a wall-clock value in a zone, as UTC. A value a DST gap shifts is taken as the later time. */
export function instantOf(
	value: Temporal.PlainDateTime,
	zone: string,
): Temporal.Instant {
	return value
		.toZonedDateTime(zone, { disambiguation: "compatible" })
		.toInstant();
}
