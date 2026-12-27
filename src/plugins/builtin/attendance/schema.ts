import * as v from "valibot";
import {
	index,
	integer,
	pgSchema,
	primaryKey,
	text,
} from "drizzle-orm/pg-core";

/*
 * The tables of `builtin:attendance`, in the plugin's own schema.
 *
 * `attendance` is the projection of the `attendees` front matter of every protocol: one row per
 * attendee entry with a resolved person, rebuilt for a protocol after each index run. Documents stay
 * the source of truth; the rows only answer counts and statistics.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const attendanceSchema = pgSchema("plugin_builtin_attendance");

export const attendance = attendanceSchema.table(
	"attendance",
	{
		protocolId: text("protocol_id").notNull(),
		/** The entry's place in the front matter list. */
		position: integer("position").notNull(),
		personId: text("person_id").notNull(),
		displayName: text("display_name").notNull(),
		/** `HH:mm` on the protocol's date; absent when the person was there from the start / to the end. */
		fromTime: text("from_time"),
		untilTime: text("until_time"),
		role: text("role"),
		/** The entry's own vote weight, overriding the group's; absent when it gives none. */
		weight: integer("weight"),
		/** The people the entry holds proxies for, resolved to person ids; absent when none. */
		proxyFor: text("proxy_for").array(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		index("attendance_person_id").on(table.personId),
	],
);

/** Whether a protocol's quorum was met when its attendance changed last, to tell a change of it. */
export const attendanceQuorum = attendanceSchema.table("attendance_quorum", {
	protocolId: text("protocol_id").primaryKey(),
	status: text("status", { enum: ["met", "not-met", "unknown"] }).notNull(),
});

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
