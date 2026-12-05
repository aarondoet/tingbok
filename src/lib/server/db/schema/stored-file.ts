import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text } from "drizzle-orm/pg-core";
import { STORED_FILE_STATES } from "../../storage/states.ts";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";

/*
 * A reference to a file in storage (SPEC §5.1, §3.6 A4 and A5, ADR 0026). The bytes never enter
 * the database. `pending` rows are reserved before their bytes are written; `committed` rows are
 * linked by a business row in the same transaction that sets them; `deleting` rows wait for the
 * cleanup job, which removes the object and then the row.
 *
 * `delete_after` is the instant after which the cleanup job may act on the row: for `pending`, the
 * end of the grace period; for `deleting`, the moment the row was marked.
 */
// raw-sql: check constraints express the state machine and the digest format, which Drizzle has no helper for.
export const storedFile = pgTable(
	"stored_file",
	{
		id: id(),
		/** The object's key in storage (`files/<uuidv7>`, chosen by the server). */
		storageKey: text("storage_key").notNull().unique(),
		state: text("state", { enum: STORED_FILE_STATES })
			.notNull()
			.default("pending"),
		/** Bytes; null until the upload is committed. */
		size: bigint("size", { mode: "number" }),
		/** Lower-case hex SHA-256 of the bytes; null until the upload is committed. */
		sha256: text("sha256"),
		mime: text("mime").notNull(),
		/** What the file is for (`attachment`, `export`, `template-asset`, ...): lower-case words. */
		kind: text("kind").notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		deleteAfter: instantTz("delete_after").notNull(),
	},
	(table) => [
		index("stored_file_state_idx").on(table.state, table.deleteAfter),
		check(
			"stored_file_state",
			sql`${table.state} IN ('pending', 'committed', 'deleting')`,
		),
		check(
			"stored_file_committed_has_bytes",
			sql`${table.state} <> 'committed' OR (${table.size} IS NOT NULL AND ${table.sha256} IS NOT NULL)`,
		),
		check(
			"stored_file_sha256",
			sql`${table.sha256} IS NULL OR ${table.sha256} ~ '^[0-9a-f]{64}$'`,
		),
		check("stored_file_size", sql`${table.size} IS NULL OR ${table.size} >= 0`),
		check("stored_file_kind", sql`${table.kind} ~ '^[a-z][a-z0-9-]*$'`),
		check(
			"stored_file_storage_key",
			sql`${table.storageKey} ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' AND length(${table.storageKey}) <= 512`,
		),
	],
);
