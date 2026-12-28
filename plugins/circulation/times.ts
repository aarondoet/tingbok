/*
 * The times of a resolution. Its deadline is a wall-clock time of its meeting type, so it keeps its time of day when
 * the clocks change in between.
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

/** When a deadline is. A time the clocks skip counts from after the change, one they repeat the first time. */
export const instantOf = (deadline: string, timeZone: string) =>
	Temporal.PlainDateTime.from(deadline).toZonedDateTime(timeZone).toInstant();

/** When to remind of a deadline: at the same time of day, some days before. */
export const remindAt = (deadline: string, days: number, timeZone: string) =>
	Temporal.PlainDateTime.from(deadline)
		.subtract({ days })
		.toZonedDateTime(timeZone)
		.toInstant();

/** The deadline a form suggests: the end of the day, some days from now. */
export const suggestedDeadline = (
	now: Temporal.Instant,
	days: number,
	timeZone: string,
): string =>
	wallText(
		now
			.toZonedDateTimeISO(timeZone)
			.toPlainDate()
			.add({ days })
			.toPlainDateTime("23:59"),
	);

/** The wall-clock time at an instant. */
export const wallTimeAt = (at: Temporal.Instant, timeZone: string) =>
	at
		.toZonedDateTimeISO(timeZone)
		.toPlainDateTime()
		.round({ smallestUnit: "minute", roundingMode: "floor" });
