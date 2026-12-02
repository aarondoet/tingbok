/**
 * Conversions between Temporal and `Date` for library boundaries (better-auth, drivers and other
 * libraries that work with `Date`). This is the only module allowed to touch `Date`.
 */
import { Temporal } from "#lib/time/temporal.ts";

/** The instant a `Date` stands for. An invalid `Date` throws a `RangeError`. */
export function instantFromDate(date: Date): Temporal.Instant {
	const ms = date.getTime();
	if (Number.isNaN(ms)) throw new RangeError("instantFromDate: invalid Date");
	return Temporal.Instant.fromEpochMilliseconds(ms);
}

/** A `Date` for an instant; sub-millisecond precision is truncated (`Date` has none). */
export function dateFromInstant(instant: Temporal.Instant): Date {
	return new Date(instant.epochMilliseconds);
}
