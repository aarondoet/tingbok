import { sql } from "drizzle-orm";
import { check, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";

/*
 * API keys: secrets that authenticate a system integration. A key belongs to no user;
 * it holds exactly its `scopes` (permissions) on every meeting type. The secret itself is shown once
 * at creation and never stored: only its SHA-256 (`key_hash`, the API-key plugin's hash) is. Expiry and
 * revocation are read at every use, on every instance.
 */
// raw-sql: the creation time defaults to the database clock, and the scope check is an SQL expression.
export const apiKey = pgTable(
	"api_key",
	{
		id: id(),
		/** The name an admin gave the key, shown in the list. */
		name: text("name").notNull(),
		/** The first characters of the secret, so admins can tell keys apart. */
		start: text("start").notNull(),
		/** SHA-256 of the secret, base64url without padding. Unique: one secret, one key. */
		keyHash: text("key_hash").notNull().unique(),
		/** The permissions the key holds on every meeting type (never empty). */
		scopes: text("scopes").array().notNull(),
		/** The admin who created the key (none once that user is deleted). */
		createdById: uuid("created_by_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		/** When the key stops working; none for a key that does not expire. */
		expiresAt: instantTz("expires_at"),
		/** When an admin revoked the key; a revoked key never works again. */
		revokedAt: instantTz("revoked_at"),
		/** The last time the key authenticated a request. */
		lastUsedAt: instantTz("last_used_at"),
	},
	(table) => [
		check("api_key_scopes_not_empty", sql`cardinality(${table.scopes}) > 0`),
	],
);
