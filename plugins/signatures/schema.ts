/*
 * Which roles sign the protocols of a meeting type, the protocols that need signatures, and the signatures. A request
 * is about the exact files of one publication: it names their checksums, and a new publication needs a new request.
 * Instants are ISO text in UTC.
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
	unique,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Level, Role } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_signatures");

export const typeSettings = pluginSchema.table("type_settings", {
	typeId: text("type_id").primaryKey(),
	roles: jsonb("roles").$type<Role[]>().notNull(),
	level: text("level").$type<Level>().notNull(),
	needsApproval: boolean("needs_approval").notNull(),
	/** After how many days to remind; 0 for never. */
	remindDays: integer("remind_days").notNull(),
	/** Since when the meeting type has roles. Protocols that were published before need no signatures. */
	since: text("since"),
});

export const request = pluginSchema.table(
	"request",
	{
		id: text("id").primaryKey(),
		protocolId: text("protocol_id").notNull(),
		typeId: text("type_id").notNull(),
		/** What the protocol was called, for the time after it is deleted. */
		typeName: text("type_name").notNull(),
		date: text("date").notNull(),
		/** Names the publication, with the checksums (SHA-256, hexadecimal) of its files. */
		publishedAt: text("published_at").notNull(),
		publicHash: text("public_hash").notNull(),
		/** Only a protocol with internal parts has a second file. */
		internalHash: text("internal_hash"),
		roles: jsonb("roles").$type<Role[]>().notNull(),
		/** The level of every signature. */
		level: text("level").$type<Level>().notNull(),
		needsApproval: boolean("needs_approval").notNull(),
		createdAt: text("created_at").notNull(),
		/** When it could be signed for the first time. */
		openedAt: text("opened_at"),
		/** When the last role signed. */
		signedAt: text("signed_at"),
		/** Names the files that the next signature with a certificate is added to. Null before the first one. */
		copyId: text("copy_id"),
		/** When the publication ended that it is about. */
		voidedAt: text("voided_at"),
	},
	(table) => [
		uniqueIndex("request_current")
			.on(table.protocolId)
			.where(
				// raw-sql: the condition of a partial index has no builder
				sql`${table.voidedAt} is null`,
			),
		index("request_protocol").on(table.protocolId),
		index("request_type").on(table.typeId),
	],
);

export const signature = pluginSchema.table(
	"signature",
	{
		id: text("id").primaryKey(),
		requestId: text("request_id")
			.notNull()
			.references(() => request.id, { onDelete: "cascade" }),
		roleId: text("role_id").notNull(),
		/** The person who signed. */
		personId: text("person_id").notNull(),
		/** The person they are now, after people were merged. */
		currentId: text("current_id").notNull(),
		/** The name they signed with. Null once the person is forgotten. */
		name: text("name"),
		at: text("at").notNull(),
	},
	(table) => [
		unique("signature_role").on(table.requestId, table.roleId),
		unique("signature_person").on(table.requestId, table.personId),
		index("signature_current").on(table.currentId),
	],
);

/**
 * A signature with a certificate that a browser has still to give. Any change of a request deletes its attempts, so the
 * one that is still there is about the files as they are.
 */
export const attempt = pluginSchema.table(
	"attempt",
	{
		id: text("id").primaryKey(),
		requestId: text("request_id")
			.notNull()
			.references(() => request.id, { onDelete: "cascade" }),
		roleId: text("role_id").notNull(),
		personId: text("person_id").notNull(),
		name: text("name").notNull(),
		/** The certificate of the key, in DER and Base64. */
		certificate: text("certificate").notNull(),
		at: text("at").notNull(),
	},
	(table) => [unique("attempt_person").on(table.requestId, table.personId)],
);

export type TypeSettings = typeof typeSettings.$inferSelect;
export type Request = typeof request.$inferSelect;
export type Signature = typeof signature.$inferSelect;
export type Attempt = typeof attempt.$inferSelect;
