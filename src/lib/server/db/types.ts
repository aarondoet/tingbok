/**
 * Drizzle column types for Temporal values:
 * `timestamptz` ↔ `Temporal.Instant`, `date` ↔ `Temporal.PlainDate`, `timestamp` ↔
 * `Temporal.PlainDateTime`, `time` ↔ `Temporal.PlainTime` and `interval` ↔ `Temporal.Duration`.
 * The connection's session time zone is UTC.
 *
 * PostgreSQL sends two text formats: top-level columns as `2026-12-24 18:30:00+00` and values
 * inside relations (JSON) as `2026-12-24T18:30:00+00:00`. The parsers accept both, and keep
 * microseconds (PostgreSQL's precision; finer digits are truncated on write).
 */
import { customType } from "drizzle-orm/pg-core";
import { Temporal } from "#lib/time/temporal.ts";

const ISO = { calendarName: "never", smallestUnit: "microsecond" } as const;

// PostgreSQL's `interval` output: `1 year 2 mons 3 days 04:05:06.789`, with a sign on the time
// part (`-01:30:00`); every part is optional, and zero is `00:00:00`.
const INTERVAL =
	/^(?:(-?\d+) years?)? ?(?:(-?\d+) mons?)? ?(?:(-?\d+) days?)? ?(?:([+-]?)(\d+):(\d{2}):(\d{2})(?:\.(\d{1,6}))?)?$/;

export function parseInstant(value: string): Temporal.Instant {
	return Temporal.Instant.from(value);
}

export function formatInstant(value: Temporal.Instant): string {
	return value.toString({ smallestUnit: "microsecond" });
}

export function parsePlainDate(value: string): Temporal.PlainDate {
	return Temporal.PlainDate.from(value);
}

export function formatPlainDate(value: Temporal.PlainDate): string {
	return value.withCalendar("iso8601").toString({ calendarName: "never" });
}

export function parsePlainDateTime(value: string): Temporal.PlainDateTime {
	return Temporal.PlainDateTime.from(value);
}

export function formatPlainDateTime(value: Temporal.PlainDateTime): string {
	return value.withCalendar("iso8601").toString(ISO);
}

export function parsePlainTime(value: string): Temporal.PlainTime {
	return Temporal.PlainTime.from(value);
}

export function formatPlainTime(value: Temporal.PlainTime): string {
	return value.toString({ smallestUnit: "microsecond" });
}

/** Reads PostgreSQL's `interval` output (see INTERVAL) as a duration. */
export function parseDuration(value: string): Temporal.Duration {
	const match = INTERVAL.exec(value.trim());
	if (!match) {
		throw new RangeError(`Not an interval: ${value}`);
	}
	const [, years, months, days, sign, hours, minutes, seconds, fraction] =
		match;
	const direction = sign === "-" ? -1 : 1;
	const microseconds = fraction ? Number(fraction.padEnd(6, "0")) : 0;
	return Temporal.Duration.from({
		years: Number(years ?? 0),
		months: Number(months ?? 0),
		days: Number(days ?? 0),
		hours: direction * Number(hours ?? 0),
		minutes: direction * Number(minutes ?? 0),
		seconds: direction * Number(seconds ?? 0),
		microseconds: direction * microseconds,
	});
}

/** A duration in ISO 8601 form, which PostgreSQL reads as an interval. */
export function formatDuration(value: Temporal.Duration): string {
	return value.toString({ smallestUnit: "microsecond" });
}

/** `timestamp with time zone` as `Temporal.Instant`. */
export const instantTz = customType<{
	data: Temporal.Instant;
	driverData: string;
}>({
	dataType: () => "timestamp with time zone",
	toDriver: formatInstant,
	fromDriver: parseInstant,
});

/** `date` as `Temporal.PlainDate`. */
export const plainDate = customType<{
	data: Temporal.PlainDate;
	driverData: string;
}>({
	dataType: () => "date",
	toDriver: formatPlainDate,
	fromDriver: parsePlainDate,
});

/** `timestamp without time zone` as `Temporal.PlainDateTime` (a wall-clock value). */
export const plainDateTime = customType<{
	data: Temporal.PlainDateTime;
	driverData: string;
}>({
	dataType: () => "timestamp without time zone",
	toDriver: formatPlainDateTime,
	fromDriver: parsePlainDateTime,
});

/** `time without time zone` as `Temporal.PlainTime` (a wall-clock time). */
export const plainTime = customType<{
	data: Temporal.PlainTime;
	driverData: string;
}>({
	dataType: () => "time without time zone",
	toDriver: formatPlainTime,
	fromDriver: parsePlainTime,
});

/** `interval` as `Temporal.Duration`. */
export const duration = customType<{
	data: Temporal.Duration;
	driverData: string;
}>({
	dataType: () => "interval",
	toDriver: formatDuration,
	fromDriver: parseDuration,
});
