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
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		index("attendance_person_id").on(table.personId),
	],
);

/** `HH:mm` on the protocol's date. */
export const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** A person id as the people plugin assigns it (`P-<n>`). */
export const PERSON_ID = /^P-\d+$/;

const clock = v.pipe(v.string(), v.regex(CLOCK_TIME));
const role = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100));

/** The optional times and role every attendee entry may carry. */
const window = {
	from: v.optional(clock),
	until: v.optional(clock),
	role: v.optional(role),
};

/**
 * One entry of the `attendees` front-matter list: a handle (shorthand for `{ person }`), a person by
 * handle or id, or a guest with a name and, once assigned, its id.
 */
export const attendeeEntry = v.union([
	v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(32)),
	v.object({
		person: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64)),
		...window,
	}),
	v.object({
		guest: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
		id: v.optional(v.pipe(v.string(), v.regex(PERSON_ID))),
		...window,
	}),
]);

export type AttendeeEntry = v.InferOutput<typeof attendeeEntry>;
