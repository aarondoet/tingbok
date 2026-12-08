/**
 * Valibot codecs for Temporal values. Each accepts the Temporal instance itself (query and command
 * arguments arrive as instances through the `transport` hook) or its ISO string (form fields are
 * always strings), and outputs the Temporal instance.
 *
 * Strings are strict: a date field takes `2026-12-24`, a date-time field `2026-12-24T18:30` (with
 * optional seconds and fraction, as `<input type="datetime-local">` sends), an instant needs `Z` or
 * an offset, and a duration is ISO 8601 (`PT1H30M`).
 */
import * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// The ISO form with a T and the document's form with a space (YYYY-MM-DD HH:mm) are both wall-clock values.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/;

/** A string that `parse` accepts, piped into the parsed value. */
function fromString<T>(pattern: RegExp | undefined, parse: (s: string) => T) {
	const parses = (s: string) => {
		if (pattern && !pattern.test(s)) return false;
		try {
			parse(s);
			return true;
		} catch {
			return false;
		}
	};
	return v.pipe(v.string(), v.check(parses), v.transform(parse));
}

function codec<T>(
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Valibot's instance() takes any class
	type: new (...args: any[]) => T,
	pattern: RegExp | undefined,
	parse: (s: string) => T,
) {
	return v.union([v.instance(type), fromString(pattern, parse)]);
}

export const vPlainDate = () =>
	codec(Temporal.PlainDate, DATE, (s) => Temporal.PlainDate.from(s));

export const vPlainDateTime = () =>
	codec(Temporal.PlainDateTime, DATE_TIME, (s) =>
		Temporal.PlainDateTime.from(s.replace(" ", "T")),
	);

export const vInstant = () =>
	codec(Temporal.Instant, undefined, (s) => Temporal.Instant.from(s));

export const vDuration = () =>
	codec(Temporal.Duration, undefined, (s) => Temporal.Duration.from(s));
