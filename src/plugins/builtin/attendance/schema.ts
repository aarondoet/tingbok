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
