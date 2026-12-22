import { pgSchema, text } from "drizzle-orm/pg-core";

/*
 * The tables of `builtin:meetings`, in the plugin's own schema.
 *
 * `meeting` links a meeting block (its identity `N-<n>`) to the planned protocol it created. The identity is the
 * key, so a meeting has at most one planned protocol and a repeated create or update finds it.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const meetingsSchema = pgSchema("plugin_builtin_meetings");

/** The sequence that numbers the meetings: `N-1`, `N-2`, … (the compile of a protocol takes the next value). */
export const meetingSeq = meetingsSchema.sequence("meeting_seq");

/** The sequence's qualified name, for `nextval` (the migration creates it under this name). */
export const MEETING_SEQUENCE = "plugin_builtin_meetings.meeting_seq";

export const meeting = meetingsSchema.table("meeting", {
	/** The meeting's identity, `N-<n>`. */
	id: text("id").primaryKey(),
	/** The protocol that holds the meeting block. */
	sourceProtocolId: text("source_protocol_id").notNull(),
	typeId: text("type_id").notNull(),
	/** The planned protocol the block created; empty once it was unlinked. */
	plannedProtocolId: text("planned_protocol_id"),
	/** The block's date as written (`YYYY-MM-DD` or `YYYY-MM-DD HH:mm`). */
	date: text("date").notNull(),
	title: text("title"),
	location: text("location"),
	/** The block's online meeting URL (`https`); the type's default applies when it is empty. */
	url: text("url"),
});
