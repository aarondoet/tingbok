/* The dates of protocols and meetings as the files write them: `2026-01-05` or `2026-01-05 18:30`. Pure. */
import { Temporal } from "@tingbok/plugin-sdk/time";

const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::00)?)?$/;

/** The date a text names, with its time when it has one; nothing for a text that is none. */
export function readDate(
	value: unknown,
): Temporal.PlainDate | Temporal.PlainDateTime | undefined {
	if (typeof value !== "string" || !DATE.test(value)) return undefined;
	try {
		return value.length === 10
			? Temporal.PlainDate.from(value)
			: Temporal.PlainDateTime.from(value.replace(" ", "T"));
	} catch {
		// The 30th of February.
		return undefined;
	}
}

export const dayOf = (
	date: Temporal.PlainDate | Temporal.PlainDateTime,
): Temporal.PlainDate =>
	date instanceof Temporal.PlainDate ? date : date.toPlainDate();

/** The date as `readDate` and the manifest of an export have it. */
export const writeDate = (
	date: Temporal.PlainDate | Temporal.PlainDateTime,
): string =>
	date instanceof Temporal.PlainDate
		? date.toString()
		: date.toString({ smallestUnit: "minute" }).replace("T", " ");
