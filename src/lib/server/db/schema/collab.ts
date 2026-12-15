import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigserial,
	bigint,
	check,
	customType,
	index,
	jsonb,
	pgTable,
	primaryKey,
	text,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";
import { apiKey } from "./api-key.ts";
import { protocol } from "./protocol.ts";

/*
 * The collaboration log (SPEC §6.4, ADR 0007): the Yjs updates of a protocol, its compacted state
 * and its saved versions. The binary columns hold Yjs's encoding, which is not file data (§3.6
 * A4), so `bytea` is the right type here.
 */

/** A Yjs binary encoding. Read as a `Uint8Array`; postgres.js returns a `Buffer`, a subclass. */
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
	dataType: () => "bytea",
	toDriver: (value) => Buffer.from(value),
	fromDriver: (value) =>
		new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});

/**
 * Who produced an update: an authenticated user, the server itself (a system edit), or a system API key
 * (SPEC §10.7: an `api` update names its key, and no user).
 */
export const DOCUMENT_UPDATE_ACTORS = ["user", "system", "api"] as const;

/** `auto`: written by the server; `named`: saved by a person; `publish`: written at publishing. */
export const DOCUMENT_VERSION_KINDS = ["auto", "named", "publish"] as const;

/**
 * One accepted Yjs update, appended in its own transaction. `id` is a bigserial: its order is the
 * order of the watermarks that catch-up reads from, so ids can commit out of order (§6.4). Compaction
 * deletes the rows it has merged, so the rows of a protocol are the updates since its last compaction.
 */
// raw-sql: check constraints express the actor values, which Drizzle has no helper for.
export const documentUpdate = pgTable(
	"document_update",
	{
		id: bigserial("id", { mode: "number" }).primaryKey(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		update: bytea("update").notNull(),
		/** The authenticated user of the connection; null for system edits and once the user is deleted. */
		userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
		/** The API key that sent an `api` update; null for every other kind of update. */
		apiKeyId: uuid("api_key_id").references(() => apiKey.id),
		actorKind: text("actor_kind", { enum: DOCUMENT_UPDATE_ACTORS }).notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		index("document_update_protocol_idx").on(table.protocolId, table.id),
		check(
			"document_update_actor",
			sql`${table.actorKind} IN ('user', 'system', 'api')`,
		),
		check(
			"document_update_api_key",
			sql`(${table.actorKind} = 'api') = (${table.apiKeyId} IS NOT NULL)`,
		),
	],
);

/**
 * The compacted Yjs state of a protocol: every update up to `up_to_id` merged. A room is rebuilt
 * from this row plus the newer updates. Compaction replaces the row and deletes the merged updates.
 */
export const documentState = pgTable("document_state", {
	protocolId: uuid("protocol_id")
		.primaryKey()
		.references(() => protocol.id, { onDelete: "cascade" }),
	/** The last `document_update` id merged into `state`; a plain number, because compaction deletes the row. */
	upToId: bigint("up_to_id", { mode: "number" }).notNull(),
	state: bytea("state").notNull(),
});

/**
 * Who wrote a run of a version's Markdown (P5-11): `length` UTF-16 units, in text order, covering the
 * whole text. `at` is the ISO instant of the update that inserted the run; null when no recorded
 * update did (text that predates attribution). `userId` is null for system edits and unknown text.
 */
export type VersionSpan = {
	length: number;
	author: "user" | "system" | "api" | "unknown";
	userId: string | null;
	/** The API key of an `api` author; null for every other author. */
	keyId: string | null;
	at: string | null;
};

/** A saved version of the text: plain Markdown, for history, diffs and restore (§6.4). */
// raw-sql: check constraints express the kinds, which Drizzle has no helper for.
export const documentVersion = pgTable(
	"document_version",
	{
		id: id(),
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		/** The last `document_update` id the version reflects. */
		upToId: bigint("up_to_id", { mode: "number" }).notNull(),
		kind: text("kind", { enum: DOCUMENT_VERSION_KINDS }).notNull(),
		label: text("label"),
		markdown: text("markdown").notNull(),
		/** Who wrote each run of `markdown`, for the diff's authorship colours; null for older versions. */
		spans: jsonb("spans").$type<VersionSpan[]>(),
		/** For a version written by a restore: the version whose text it restored; null once that is gone. */
		restoredFromId: uuid("restored_from_id").references(
			(): AnyPgColumn => documentVersion.id,
			{ onDelete: "set null" },
		),
		createdBy: uuid("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		index("document_version_protocol_idx").on(
			table.protocolId,
			table.createdAt,
		),
		check(
			"document_version_kind",
			sql`${table.kind} IN ('auto', 'named', 'publish')`,
		),
	],
);

/**
 * Who inserted and who deleted the content of one `document_update`, as Yjs id sets (ADR 0008). One
 * row per update, written in the transaction that appends the update. It has no foreign key to
 * `document_update`: compaction deletes the log rows, and attribution must outlive them. `user_id` is
 * the connection's user, never the client ID, and is null once the user is deleted.
 */
// raw-sql: check constraints express the actor values, which Drizzle has no helper for.
export const documentAttribution = pgTable(
	"document_attribution",
	{
		protocolId: uuid("protocol_id")
			.notNull()
			.references(() => protocol.id, { onDelete: "cascade" }),
		/** The `document_update` id this row describes; a plain number, since the log rows get deleted. */
		updateId: bigint("update_id", { mode: "number" }).notNull(),
		userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
		/** The API key of an `api` update; null for every other kind. */
		apiKeyId: uuid("api_key_id").references(() => apiKey.id),
		actorKind: text("actor_kind", { enum: DOCUMENT_UPDATE_ACTORS }).notNull(),
		/** The Yjs id set of the content the update inserted. */
		inserts: bytea("inserts").notNull(),
		/** The Yjs id set of the content the update deleted. */
		deletes: bytea("deletes").notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.updateId] }),
		check(
			"document_attribution_actor",
			sql`${table.actorKind} IN ('user', 'system', 'api')`,
		),
		check(
			"document_attribution_api_key",
			sql`(${table.actorKind} = 'api') = (${table.apiKeyId} IS NOT NULL)`,
		),
	],
);

/** A row of `document_attribution`. */
export type DocumentAttributionRow = typeof documentAttribution.$inferSelect;
