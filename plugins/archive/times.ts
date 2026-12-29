import { Temporal } from "@tingbok/plugin-sdk/time";

/** The wall-clock time of an instant, `YYYY-MM-DDTHH:mm`. */
export const wallTime = (at: string, timeZone: string): string =>
	Temporal.Instant.from(at)
		.toZonedDateTimeISO(timeZone)
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" });
