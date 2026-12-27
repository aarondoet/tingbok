import { sql } from "drizzle-orm";
import { boolean, check, index, pgSchema, text } from "drizzle-orm/pg-core";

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

/** What was last announced of each planned protocol's meeting (`schedule.ts`); a row lives as long as it is planned. */
export const scheduled = meetingsSchema.table("scheduled", {
	protocolId: text("protocol_id").primaryKey(),
	typeId: text("type_id").notNull(),
	/** `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
	date: text("date").notNull(),
	location: text("location"),
});

/**
 * The approval of a protocol's minutes, a fact beside its frozen text. `kind` is `meeting` (approved on
 * `approvedOn`, optionally at `approvingProtocolId`), `circulation` (with an optional `reference`) or null: not
 * approved, while a linked `motionId` may still approve it. `textHash` is the SHA-256 of the public text the
 * approval was given for; a republish with another text sets `stale`.
 */
export const approval = meetingsSchema.table(
	"approval",
	{
		protocolId: text("protocol_id").primaryKey(),
		kind: text("kind"),
		/** `YYYY-MM-DD`. */
		approvedOn: text("approved_on"),
		approvingProtocolId: text("approving_protocol_id"),
		reference: text("reference"),
		/** The approval motion (`M-<n>`) of `builtin:motions` the approval follows. */
		motionId: text("motion_id"),
		textHash: text("text_hash"),
		stale: boolean("stale").notNull().default(false),
	},
	(table) => [
		check(
			"approval_kind",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`${table.kind} IS NULL OR ${table.kind} IN ('meeting', 'circulation')`,
		),
		check(
			"approval_meeting_date",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`(${table.kind} = 'meeting') = (${table.approvedOn} IS NOT NULL)`,
		),
		check(
			"approval_hash",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`${table.kind} IS NULL OR ${table.textHash} IS NOT NULL`,
		),
		check(
			"approval_present",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`${table.kind} IS NOT NULL OR ${table.motionId} IS NOT NULL`,
		),
		check(
			"approval_reference",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`${table.reference} IS NULL OR (${table.kind} = 'circulation' AND char_length(${table.reference}) BETWEEN 1 AND 200)`,
		),
		check(
			"approval_approving_protocol",
			// raw-sql: a check constraint, which Drizzle takes only as SQL.
			sql`${table.approvingProtocolId} IS NULL OR ${table.kind} = 'meeting'`,
		),
		index("approval_motion_id").on(table.motionId),
		index("approval_approving_protocol_id").on(table.approvingProtocolId),
	],
);
