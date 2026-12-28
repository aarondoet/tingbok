import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz, plainDateTime } from "../types.ts";
import { user } from "./auth.ts";
import { INDEXING_VALUES, meetingType } from "./meeting-types.ts";
import { storedFile } from "./stored-file.ts";

/*
 * Protocols and what hangs off them (§5.1): the lifecycle, the denormalised projections the indexer
 * writes from the text, attachments, exports and rule runs. The text itself is not in these tables
 * (it lives in the document tables, §6.4).
 */

/** The lifecycle of a protocol (§5.1). */
export const PROTOCOL_STATUSES = [
	"planned",
	"in-progress",
	"draft",
	"publishing",
	"published",
] as const;

/** Who may read an attachment or an export: the public version or the internal one. */
export const ACCESS_VALUES = ["public", "internal"] as const;

// raw-sql: check constraints on the status, the slug, the indexing value, the publish and draft invariants, which Drizzle expresses as SQL.
/** A protocol of a meeting type. */
export const protocol = pgTable(
	"protocol",
	{
		id: id(),
		/** `<lower(short name)>-<YYYY-MM-DD>[-n]`, unique; collisions are resolved when the protocol is created. */
		slug: text("slug").notNull().unique(),
		typeId: uuid("type_id")
			.notNull()
			.references(() => meetingType.id),
		status: text("status", { enum: PROTOCOL_STATUSES })
			.notNull()
			.default("planned"),
		/** Wall-clock start and end from the front matter, written by the indexer; empty until it ran, and while the text gives none. */
		startsAtLocal: plainDateTime("starts_at_local"),
		endsAtLocal: plainDateTime("ends_at_local"),
		/** The protocol has a date and no time of day. */
		dateOnly: boolean("date_only").notNull().default(false),
		/** Set when the agenda lock rule fires (§10.4). */
		agendaLockedAt: instantTz("agenda_locked_at"),
		/** The first transition to `draft`; never reset. The anchor of relative reminders (§9.1). */
		draftedAt: instantTz("drafted_at"),
		/** The time of the last compile, and the last document update it covered. */
		compiledAt: instantTz("compiled_at"),
		/** A `document_update` id. No foreign key: compaction deletes the merged updates, so the watermark that survives is `document_state.up_to_id` (decided in P5-3). */
		compiledUpToId: bigint("compiled_up_to_id", { mode: "number" }),
		/** Frozen copies written at publishing, in the same transaction as the status (§10.5). */
		publishedAt: instantTz("published_at"),
		publishedBy: uuid("published_by").references(() => user.id, {
			onDelete: "set null",
		}),
		publishedMarkdown: text("published_markdown"),
		publishedMarkdownPublic: text("published_markdown_public"),
		/** The last `document_update` id the indexer's projection covers. A plain number, as `compiled_up_to_id` (compaction deletes log rows). */
		indexedUpToId: bigint("indexed_up_to_id", { mode: "number" }),
		/** Whether the text has any internal part; written by the indexer. */
		hasInternal: boolean("has_internal").notNull().default(false),
		/** Whether search engines may index this protocol's public pages (§10.9). */
		indexing: text("indexing", { enum: INDEXING_VALUES })
			.notNull()
			.default("inherit"),
		/**
		 * What a plugin created this protocol for (its stable origin key, `protocols.create` in the SDK). Unique, so a
		 * repeated creation for the same origin returns the protocol that exists; null for every other protocol.
		 */
		originKey: text("origin_key"),
		/** Compare-and-set for every transition and update. */
		version: integer("version").notNull().default(1),
		createdBy: uuid("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		index("protocol_type_starts_idx").on(table.typeId, table.startsAtLocal),
		uniqueIndex("protocol_origin_key")
			.on(table.originKey)
			.where(sql`${table.originKey} IS NOT NULL`),
		check(
			"protocol_slug",
			sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]*-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]+)?$'`,
		),
		check(
			"protocol_status",
			sql`${table.status} IN ('planned', 'in-progress', 'draft', 'publishing', 'published')`,
		),
		check(
			"protocol_indexing",
			sql`${table.indexing} IN ('inherit', 'index', 'noindex')`,
		),
		check("protocol_version", sql`${table.version} >= 1`),
		// A protocol that has left the planned and in-progress states has been drafted at least once.
		check(
			"protocol_drafted",
			sql`${table.status} IN ('planned', 'in-progress') OR ${table.draftedAt} IS NOT NULL`,
		),
		// A published protocol carries its frozen copies.
		check(
			"protocol_published",
			sql`${table.status} <> 'published' OR (${table.publishedAt} IS NOT NULL AND ${table.publishedMarkdown} IS NOT NULL AND ${table.publishedMarkdownPublic} IS NOT NULL)`,
		),
	],
);

// raw-sql: check constraints on the positions, the internal fields and the anchor of an internal item, which Drizzle expresses as SQL.
/**
 * The agenda: the level-2 headings of the text, in order. `title` is always public-safe; the real
 * heading of an internal item is in `internal_title`, read only through the internal path (§5.1).
 */
export const agendaItem = pgTable(
	"agenda_item",
	{
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		title: text("title").notNull(),
		internal: boolean("internal").notNull().default(false),
		internalTitle: text("internal_title"),
		anchor: text("anchor").notNull(),
		startOffset: integer("start_offset").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		uniqueIndex("agenda_item_anchor").on(table.protocolId, table.anchor),
		check("agenda_item_position", sql`${table.position} >= 0`),
		check("agenda_item_start_offset", sql`${table.startOffset} >= 0`),
		check(
			"agenda_item_internal_title",
			sql`${table.internalTitle} IS NULL OR ${table.internal}`,
		),
		check(
			"agenda_item_internal_anchor",
			sql`NOT ${table.internal} OR ${table.anchor} ~ '^internal-[0-9]+$'`,
		),
	],
);

// raw-sql: a check constraint on the access value and a functional unique index on lower(name), which Drizzle expresses as SQL.
/**
 * A file attached to a protocol, embeddable by name from the document (§4.16). Names are unique per
 * protocol ignoring case. The bytes are in storage (`stored_file`).
 */
export const protocolAttachment = pgTable(
	"protocol_attachment",
	{
		id: id(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		access: text("access", { enum: ACCESS_VALUES }).notNull(),
		fileId: uuid("file_id")
			.notNull()
			.references(() => storedFile.id),
		uploadedBy: uuid("uploaded_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		uniqueIndex("protocol_attachment_name_lower").on(
			table.protocolId,
			sql`lower(${table.name})`,
		),
		check("protocol_attachment_name", sql`${table.name} <> ''`),
		check(
			"protocol_attachment_access",
			sql`${table.access} IN ('public', 'internal')`,
		),
	],
);

// raw-sql: a check constraint on the access value and the kind's format, and a unique constraint over three columns, which Drizzle expresses as SQL.
/**
 * A rendered export of a protocol or of one of its parts (`kind`), per access level. The file is in
 * storage; a published protocol's PDFs are served from these rows (§5.1).
 */
export const protocolExport = pgTable(
	"protocol_export",
	{
		id: id(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		/** `protocol`, or a plugin's kind such as `builtin:motions/decision:M-4`. */
		kind: text("kind").notNull(),
		access: text("access", { enum: ACCESS_VALUES }).notNull(),
		fileId: uuid("file_id")
			.notNull()
			.references(() => storedFile.id),
		/** The version of the template the export was rendered with (§10.5). */
		templateVersion: integer("template_version").notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		uniqueIndex("protocol_export_unique").on(
			table.protocolId,
			table.kind,
			table.access,
		),
		check(
			"protocol_export_kind",
			sql`${table.kind} ~ '^[a-zA-Z][a-zA-Z0-9:/._-]*$' AND length(${table.kind}) <= 200`,
		),
		check(
			"protocol_export_access",
			sql`${table.access} IN ('public', 'internal')`,
		),
		check(
			"protocol_export_template_version",
			sql`${table.templateVersion} >= 1`,
		),
	],
);

// raw-sql: a check constraint on the rule's id and a unique constraint over two columns, which Drizzle expresses as SQL.
/**
 * A rule's execution on a protocol (§10.4). The unique constraint makes a firing happen once, however
 * many instances run its job.
 */
export const ruleRun = pgTable(
	"rule_run",
	{
		id: id(),
		/** The rule's id within its meeting type. */
		rule: text("rule").notNull(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		firedAt: instantTz("fired_at").notNull(),
		result: jsonb("result").notNull(),
	},
	(table) => [
		uniqueIndex("rule_run_rule_protocol").on(table.rule, table.protocolId),
		check("rule_run_rule", sql`length(${table.rule}) BETWEEN 1 AND 200`),
	],
);

/**
 * An occasion of a plugin's rule trigger that a rule waits for (`ctx.rules.fire`): one row per rule, protocol and
 * key, so a repeated report starts a rule once. The rule runs `occurred_at` plus its delay; `fired_at` and
 * `result` are set when it ran, in the transaction of its action. Rules on core's own triggers are in `rule_run`.
 */
// raw-sql: the check constraints, which Drizzle expresses as SQL.
export const ruleOccurrence = pgTable(
	"rule_occurrence",
	{
		id: id(),
		/** The rule's id within its meeting type. */
		rule: text("rule").notNull(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		/** The trigger's id, `<plugin>/<name>`: a rule that waits for another one by now does not run. */
		trigger: text("trigger").notNull(),
		/** The plugin's name for the occasion. */
		key: text("key").notNull(),
		occurredAt: instantTz("occurred_at").notNull(),
		firedAt: instantTz("fired_at"),
		result: jsonb("result"),
	},
	(table) => [
		// The protocol leads, because the scheduler reads the occasions of one protocol.
		uniqueIndex("rule_occurrence_protocol_rule_key").on(
			table.protocolId,
			table.rule,
			table.key,
		),
		check("rule_occurrence_rule", sql`length(${table.rule}) BETWEEN 1 AND 200`),
		check("rule_occurrence_key", sql`length(${table.key}) BETWEEN 1 AND 200`),
		check(
			"rule_occurrence_result",
			sql`(${table.firedAt} IS NULL) = (${table.result} IS NULL)`,
		),
	],
);

/**
 * The `#tag` names a protocol's text uses, written by the indexer in the same transaction as its agenda.
 * They feed the editors' tag completion; the names are read only through the permission filter of the
 * protocol's meeting type, so a tag that appears only in internal text stays with its readers.
 */
// raw-sql: a check constraint on the tag, which Drizzle expresses as SQL.
export const protocolTag = pgTable(
	"protocol_tag",
	{
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		tag: text("tag").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.tag] }),
		index("protocol_tag_tag").on(table.tag),
		check("protocol_tag_tag_not_empty", sql`length(${table.tag}) > 0`),
	],
);
