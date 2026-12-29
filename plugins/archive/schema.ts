/*
 * The targets, and what became of each file. A file is written down before it is sent, once for each target and
 * content, so that an event that is delivered twice, or to two instances, archives it once. Instants are ISO text in
 * UTC with milliseconds, ordered as text.
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	foreignKey,
	index,
	integer,
	pgSchema,
	primaryKey,
	text,
	unique,
} from "drizzle-orm/pg-core";
import type { Correction, Kind, Moment, State, Version } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_archive");

export const target = pluginSchema.table(
	"target",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull().unique(),
		kind: text("kind").$type<Kind>().notNull(),
		address: text("address").notNull(),
		/** The user name of a WebDAV server; empty for Paperless. */
		login: text("login").notNull(),
		/** Sealed by the host (`ctx.secrets`): a password or a token. */
		secret: text("secret").notNull(),
		version: text("version").$type<Version>().notNull(),
		correction: text("correction").$type<Correction>().notNull(),
		/** The patterns (`patterns.ts`): folders and file name in WebDAV, the title in Paperless. */
		folder: text("folder").notNull(),
		file: text("file").notNull(),
		tags: text("tags").array().notNull(),
		correspondent: text("correspondent").notNull(),
		documentType: text("document_type").notNull(),
		/** Since a file failed for good, and until one arrives again. The administrators got a mail. */
		isFailing: boolean("is_failing").notNull().default(false),
		/** Counts how often it worked again, so that each failure is told once. */
		recoveries: integer("recoveries").notNull().default(0),
	},
	(table) => [
		check(
			"target_kind",
			// raw-sql: a check constraint has no builder
			sql`${table.kind} in ('webdav', 'paperless')`,
		),
		check(
			"target_version",
			// raw-sql: a check constraint has no builder
			sql`${table.version} in ('public', 'complete')`,
		),
		check(
			"target_correction",
			// raw-sql: a check constraint has no builder
			sql`${table.correction} in ('keep', 'replace')`,
		),
	],
);

/** A protocol in a target. Its path is decided once, and no other protocol of the target gets the same. */
export const entry = pluginSchema.table(
	"entry",
	{
		targetId: text("target_id")
			.notNull()
			.references(() => target.id, { onDelete: "cascade" }),
		protocolId: text("protocol_id").notNull(),
		/** The path without version and ending, or the title in Paperless. */
		base: text("base").notNull(),
		/** Where the newest file is: a path, or the number of a document. Null before the first. */
		current: text("current"),
	},
	(table) => [
		primaryKey({ columns: [table.targetId, table.protocolId] }),
		unique("entry_base").on(table.targetId, table.base),
	],
);

export const upload = pluginSchema.table(
	"upload",
	{
		id: text("id").primaryKey(),
		targetId: text("target_id").notNull(),
		protocolId: text("protocol_id").notNull(),
		moment: text("moment").$type<Moment>().notNull(),
		version: text("version").$type<Version>().notNull(),
		/** The SHA-256 of the file. Before each attempt the file is made sure to be still this one. */
		hash: text("hash").notNull(),
		/** When the protocol was published that the file is of. */
		publishedAt: text("published_at").notNull(),
		state: text("state").$type<State>().notNull(),
		attempts: integer("attempts").notNull(),
		/** Before this instant nobody tries again. */
		dueAt: text("due_at").notNull(),
		/** A code (`refusal.ts`), never the text of an error. */
		lastError: text("last_error"),
		/** What Paperless works on since an earlier attempt. */
		task: text("task"),
		/** Where this file is, once it was sent. */
		place: text("place"),
		createdAt: text("created_at").notNull(),
		sentAt: text("sent_at"),
	},
	(table) => [
		foreignKey({
			name: "upload_entry",
			columns: [table.targetId, table.protocolId],
			foreignColumns: [entry.targetId, entry.protocolId],
		}).onDelete("cascade"),
		unique("upload_once").on(table.targetId, table.protocolId, table.hash),
		index("upload_created").on(table.createdAt),
		check(
			"upload_state",
			// raw-sql: a check constraint has no builder
			sql`${table.state} in ('queued', 'sent', 'failed')`,
		),
		check(
			"upload_moment",
			// raw-sql: a check constraint has no builder
			sql`${table.moment} in ('published', 'approved', 'signed')`,
		),
	],
);

export type Target = typeof target.$inferSelect;
export type Entry = typeof entry.$inferSelect;
export type Upload = typeof upload.$inferSelect;
