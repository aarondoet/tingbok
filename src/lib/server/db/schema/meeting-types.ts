import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	jsonb,
	pgTable,
	primaryKey,
	text,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";

/*
 * Meeting types and who may access them (SPEC §5.1, §10.1). For now only what the permission
 * policy reads; the meeting type's other columns come with the protocol tables.
 */

// raw-sql: the empty object as the default of plugin_config, which Drizzle's jsonb default does not write as SQL.
/** A meeting type. */
export const meetingType = pgTable("meeting_type", {
	id: id(),
	/** Published protocols of this type may be read without signing in (public version only). */
	anonymousRead: boolean("anonymous_read").notNull().default(false),
	/** The settings of each plugin for this type, keyed by plugin id (ADR 0037). */
	pluginConfig: jsonb("plugin_config")
		.notNull()
		.default(sql`'{}'::jsonb`),
});

/**
 * A type's four access lists (`public`, `internal`, `editorial`, `manage`): one row per group on
 * a list. Group names are matched verbatim and need not have been seen yet. The lists of a type
 * are replaced in one transaction.
 */
// raw-sql: a check constraint on the level, which Drizzle expresses as SQL.
export const meetingTypeAccess = pgTable(
	"meeting_type_access",
	{
		typeId: uuid("type_id")
			.notNull()
			.references(() => meetingType.id, { onDelete: "cascade" }),
		level: text("level", {
			enum: ["public", "internal", "editorial", "manage"],
		}).notNull(),
		groupName: text("group_name").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.typeId, table.level, table.groupName] }),
		check(
			"meeting_type_access_level",
			sql`${table.level} IN ('public', 'internal', 'editorial', 'manage')`,
		),
	],
);
