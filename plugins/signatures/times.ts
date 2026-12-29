import { Temporal } from "@tingbok/plugin-sdk/time";

export const instantText = (at: Temporal.Instant): string =>
	at.toString({ smallestUnit: "millisecond" });

/** The wall-clock time at a stored instant, as text: `YYYY-MM-DDTHH:mm`. */
export const wallTime = (at: string, timeZone: string): string =>
	Temporal.Instant.from(at)
		.toZonedDateTimeISO(timeZone)
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" });

/** When to remind: some days after an instant, at the same time of day. */
export const remindAt = (
	at: string,
	days: number,
	timeZone: string,
): Temporal.Instant =>
	Temporal.Instant.from(at)
		.toZonedDateTimeISO(timeZone)
		.add({ days })
		.toInstant();
