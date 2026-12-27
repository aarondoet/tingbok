import {
	customType,
	pgSchema,
	boolean,
	index,
	integer,
	text,
	uniqueIndex,
	jsonb,
	bigint,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/*
 * The tables of `builtin:search`, in the plugin's own schema. The index is a projection of the other
 * plugins' entries (pushed), of the protocols (read through `ctx.protocols`) and of the attachments' texts;
 * nothing here is the source of truth, and a full sync or rebuild restores every row.
 *
 * `search_entry.tsv` is a stored generated column: the weighted vector of the title (A), the headings (B)
 * and the body (C), built with the entry's own text-search configuration.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const searchSchema = pgSchema("plugin_builtin_search");

/** A PostgreSQL text-search configuration (`german`, `english` or `simple`). */
const regconfig = customType<{ data: string; driverData: string }>({
	dataType: () => "regconfig",
});

/** A text-search vector. */
const tsvector = customType<{ data: string; driverData: string }>({
	dataType: () => "tsvector",
});

/** A registered kind of entry: the calling plugin's own source kind (`<pluginId>/<kind>`). */
export const searchSourceKind = searchSchema.table("search_source_kind", {
	id: text("id").primaryKey(),
	pluginId: text("plugin_id").notNull(),
	label: text("label").notNull(),
	icon: text("icon").notNull(),
	/** The declared facets: `{ key, label, type, options? }[]`. */
	facets: jsonb("facets").notNull(),
	updatedAt: text("updated_at").notNull(),
});

/** One indexed source at one access level. */
export const searchEntry = searchSchema.table(
	"search_entry",
	{
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		sourceKey: text("source_key").notNull(),
		/** The protocol an entry was made from (its public and internal entries, its attachments); null for a provider's entry. */
		protocolId: text("protocol_id"),
		/** The meeting type whose `language` setting applies; null for the instance default. */
		languageTypeId: text("language_type_id"),
		/** `public` or `internal`. */
		access: text("access").notNull(),
		kind: text("kind").notNull(),
		pluginId: text("plugin_id").notNull(),
		/** The meeting types whose readers may find the entry (`[]` for an authenticated audience). */
		audienceTypeIds: text("audience_type_ids").array().notNull(),
		/** Whether every signed-in user may find the entry. */
		audienceAuthenticated: boolean("audience_authenticated").notNull(),
		language: regconfig("language").notNull(),
		title: text("title").notNull(),
		headings: text("headings").notNull(),
		body: text("body").notNull(),
		url: text("url").notNull(),
		/** The permission a result needs to be a link; absent means the result is plain text. */
		linkPermission: text("link_permission"),
		/** The entry's date, `YYYY-MM-DD`. */
		date: text("date"),
		facets: jsonb("facets").notNull(),
		badges: jsonb("badges").notNull(),
		/** Whether an anonymous visitor may find the entry. */
		anonymous: boolean("anonymous").notNull(),
		payloadHash: text("payload_hash").notNull(),
		/** The sync run that last upserted the entry; `""` for a push outside a run. */
		syncRun: text("sync_run").notNull(),
		tsv: tsvector("tsv").generatedAlwaysAs(
			() =>
				// raw-sql: a stored generated column needs the weighted vector of the row's own configuration.
				sql`setweight(to_tsvector(${sql.identifier("language")}, coalesce(${sql.identifier("title")}, '')), 'A') || setweight(to_tsvector(${sql.identifier("language")}, coalesce(${sql.identifier("headings")}, '')), 'B') || setweight(to_tsvector(${sql.identifier("language")}, coalesce(${sql.identifier("body")}, '')), 'C')`,
		),
	},
	(table) => [
		uniqueIndex("search_entry_source_access").on(table.sourceKey, table.access),
		index("search_entry_tsv").using("gin", table.tsv),
		index("search_entry_audience").using("gin", table.audienceTypeIds),
		index("search_entry_facets").using(
			"gin",
			table.facets.op("jsonb_path_ops"),
		),
		index("search_entry_kind_date").on(table.kind, table.date),
		index("search_entry_protocol").on(table.protocolId),
		index("search_entry_language_type").on(table.languageTypeId),
	],
);

/** The text of an attachment, read once by the extractor of another plugin (see `extraction.ts`). */
export const attachmentText = searchSchema.table(
	"attachment_text",
	{
		attachmentId: text("attachment_id").primaryKey(),
		protocolId: text("protocol_id").notNull(),
		/** The key of the extractor, `<pluginId>/<id>`, and the version of its plugin. */
		extractor: text("extractor").notNull(),
		version: text("version").notNull(),
		/** Empty when the file has no text or could not be read. */
		text: text("text").notNull(),
		failed: boolean("failed").notNull(),
	},
	(table) => [index("attachment_text_protocol").on(table.protocolId)],
);

/** The time of the last full rebuild of the index, one row. */
export const searchRebuild = searchSchema.table("search_rebuild", {
	id: integer("id").primaryKey(),
	finishedAt: text("finished_at"),
	runId: text("run_id"),
});
