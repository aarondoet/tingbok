/*
 * An entry of the `attendees` front matter. Apart from the tables (schema.ts), because the manifest needs it
 * and is part of the editors' code.
 */
import * as v from "valibot";

/** `HH:mm` on the protocol's date. */
export const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** A person id as the people plugin assigns it (`P-<n>`). */
export const PERSON_ID = /^P-\d+$/;

/** The largest vote weight, as for a group member in the people registry. */
export const MAX_WEIGHT = 1_000_000;

const clock = v.pipe(v.string(), v.regex(CLOCK_TIME));
const role = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100));
const handleOrId = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(64),
);

/** The people an attendee votes for by proxy: handles or person ids. */
export const proxyList = v.pipe(
	v.array(handleOrId),
	v.minLength(1),
	v.maxLength(100),
);

/** The optional times, role and proxies every attendee entry may carry. */
const window = {
	from: v.optional(clock),
	until: v.optional(clock),
	role: v.optional(role),
	proxyFor: v.optional(proxyList),
};

/**
 * One entry of the `attendees` front-matter list: a handle (shorthand for `{ person }`), a person by
 * handle or id, or a guest with a name and, once assigned, its id. A person may carry a vote weight for
 * this meeting; any entry may hold proxies (`proxyFor`), and a guest holding them votes for the people
 * it represents, not for itself.
 */
export const attendeeEntry = v.union([
	v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(32)),
	v.object({
		person: handleOrId,
		/** The person's vote weight in this meeting, instead of the one of the expected-members group. */
		weight: v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_WEIGHT)),
		),
		...window,
	}),
	v.object({
		guest: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
		id: v.optional(v.pipe(v.string(), v.regex(PERSON_ID))),
		...window,
	}),
]);

export type AttendeeEntry = v.InferOutput<typeof attendeeEntry>;
