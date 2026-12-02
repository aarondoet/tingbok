/**
 * Drizzle column types for Temporal values:
 * `timestamptz` ↔ `Temporal.Instant`, `date` ↔ `Temporal.PlainDate`, `timestamp` ↔
 * `Temporal.PlainDateTime`. The connection's session time zone is UTC.
 *
 * PostgreSQL sends two text formats: top-level columns as `2026-12-24 18:30:00+00` and values
 * inside relations (JSON) as `2026-12-24T18:30:00+00:00`. The parsers accept both, and keep
 * microseconds (PostgreSQL's precision; finer digits are truncated on write).
 */
import { customType } from "drizzle-orm/pg-core";
import { Temporal } from "#lib/time/temporal.ts";

const ISO = { calendarName: "never", smallestUnit: "microsecond" } as const;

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
