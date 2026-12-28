import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	jsonb,
	pgTable,
	primaryKey,
	text,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { INDEXING_VALUES } from "#lib/meeting-types/values.ts";
import type { FieldDef } from "#lib/syntax/frontmatter.ts";
import type { StoredRecurrence } from "@tingbok/plugin-sdk/recurrence";
import { id } from "../columns.ts";
import { duration, plainTime } from "../types.ts";
import { pdfTemplate } from "./pdf-template.ts";

/*
 * Meeting types and who may access them (§5.1). The protocol tables that refer to a meeting type
 * are in protocol.ts.
 */

export { INDEXING_VALUES };

/** One agenda item of a type (`{ title, content? }`). */
export type AgendaItem = { title: string; content?: string };

// raw-sql: the empty arrays and the empty object as defaults of jsonb columns, which Drizzle's jsonb default does not write as SQL.
// raw-sql: check constraints on the name, the short name (case-insensitive unique index), the indexing value, the duration and the JSON shapes, which Drizzle expresses as SQL.
/** A meeting type. */
export const meetingType = pgTable(
	"meeting_type",
	{
		id: id(),
		/** Unique, 1 to 80 characters. */
		name: text("name").notNull().unique(),
		/**
		 * 1 to 16 letters, digits and hyphens, in any case. Unique ignoring case (see the index below); the
		 * stored casing is the one shown and written to `type:`.
		 */
		shortName: text("short_name").notNull(),
		/** Published protocols of this type may be read without signing in (public version only). */
		anonymousRead: boolean("anonymous_read").notNull().default(false),
		/** Whether search engines may index this type's public pages (§10.9). */
		indexing: text("indexing", { enum: INDEXING_VALUES })
			.notNull()
			.default("inherit"),
		/** `{ rrule, dtstart }` (§5.3), or null for a type without a recurrence. */
		recurrence: jsonb("recurrence").$type<StoredRecurrence>(),
		/** The wall-clock start and the length of a meeting of this type, as defaults. */
		defaultStartTime: plainTime("default_start_time"),
		defaultDuration: duration("default_duration"),
		/** The agenda items before and after the protocol's own (`{ title, content? }`, in order). */
		agendaStart: jsonb("agenda_start")
			.$type<AgendaItem[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		agendaEnd: jsonb("agenda_end")
			.$type<AgendaItem[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		/** The declared metadata fields (§5.2). */
		fields: jsonb("fields")
			.$type<FieldDef[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		/** The automation rules (§10.4). */
		rules: jsonb("rules")
			.notNull()
			.default(sql`'[]'::jsonb`),
		/** The settings of each plugin for this type, keyed by plugin id (ADR 0037). */
		pluginConfig: jsonb("plugin_config")
			.notNull()
			.default(sql`'{}'::jsonb`),
		/** The PDF template of the type's exports; null uses the template that ships with the app (§10.5). */
		templateId: uuid("template_id").references(() => pdfTemplate.id, {
			onDelete: "set null",
		}),
	},
	(table) => [
		uniqueIndex("meeting_type_short_name_lower").on(
			sql`lower(${table.shortName})`,
		),
		check("meeting_type_name", sql`length(${table.name}) BETWEEN 1 AND 80`),
		check(
			"meeting_type_short_name",
			sql`${table.shortName} ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,15}$'`,
		),
		check(
			"meeting_type_indexing",
			sql`${table.indexing} IN ('inherit', 'index', 'noindex')`,
		),
		check(
			"meeting_type_default_duration",
			sql`${table.defaultDuration} IS NULL OR ${table.defaultDuration} > interval '0'`,
		),
		check(
			"meeting_type_json_shapes",
			sql`(${table.recurrence} IS NULL OR jsonb_typeof(${table.recurrence}) = 'object') AND jsonb_typeof(${table.agendaStart}) = 'array' AND jsonb_typeof(${table.agendaEnd}) = 'array' AND jsonb_typeof(${table.fields}) = 'array' AND jsonb_typeof(${table.rules}) = 'array'`,
		),
	],
);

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
