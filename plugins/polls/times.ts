/*
 * The times of a poll. Dates to choose and deadlines are wall-clock times in the time zone the poll was started in, so
 * they keep their time of day when the clocks change in between.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";

/** A wall-clock time as a form sends it and the database keeps it: `YYYY-MM-DDTHH:mm`. */
export const WALL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** The time a text names; undefined for text that names none. */
export function wallTime(text: string): Temporal.PlainDateTime | undefined {
	if (!WALL_TIME.test(text)) return undefined;
	try {
		return Temporal.PlainDateTime.from(text);
	} catch {
		return undefined;
	}
}

export const wallText = (time: Temporal.PlainDateTime): string =>
	time.toString({ smallestUnit: "minute" });

/** When a wall-clock time is. One the clocks skip counts from after the change, one they repeat the first time. */
export const instantOf = (time: string, timeZone: string) =>
	Temporal.PlainDateTime.from(time).toZonedDateTime(timeZone).toInstant();

/** When to remind of a deadline: at the same time of day, the day before. */
export const remindAt = (deadline: string, timeZone: string) =>
	Temporal.PlainDateTime.from(deadline)
		.subtract({ days: 1 })
		.toZonedDateTime(timeZone)
		.toInstant();

/** The same moment on the clocks of another time zone. */
export const inZone = (
	time: string,
	from: string,
	to: string,
): Temporal.PlainDateTime =>
	Temporal.PlainDateTime.from(time)
		.toZonedDateTime(from)
		.withTimeZone(to)
		.toPlainDateTime();
