import { Temporal } from "@tingbok/plugin-sdk/time";
import { GeneralizedTime } from "asn1js";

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

/** An instant as the libraries for certificates and PDFs want it, to the second. */
export const libraryTime = (at: Temporal.Instant) =>
	new GeneralizedTime({
		value: at.toString({ smallestUnit: "second" }).replaceAll(/[-:T]/g, ""),
	}).toDate();
