import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
} from "drizzle-orm/pg-core";

/*
 * The table of `builtin:mail`, in the plugin's own schema.
 *
 * `mail_delivery` is the delivery log and the outbox of mail: one row per mail, written in the transaction
 * that queues it, with the idempotency key that makes a repeated queueing a no-op. A row's state only
 * moves forward: `queued` → `sending` → `sent`, or `queued` → `failed` after the last attempt; a retry of a
 * failed mail starts from `queued` again. `omitted` and `dry-run` rows are final when written.
 *
 * The body and the attachments are kept while a mail is pending or failed (a retry needs them) and are
 * cleared when it is sent. The attachments are plugin files (`ctx.storage`); the rows name them.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const mailSchema = pgSchema("plugin_builtin_mail");

export const DELIVERY_STATES = [
	"queued",
	"sending",
	"sent",
	"failed",
	"omitted",
	"dry-run",
] as const;

export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** Why a mail exists: a publication, a call of another plugin, or a test mail. */
export const DELIVERY_KINDS = ["publish", "send", "test"] as const;

export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

/** A file of a mail: its key in the plugin's storage, the name it is sent under, and its type. */
export type AttachmentRef = {
	key: string;
	filename: string;
	contentType: string;
};

export const delivery = mailSchema.table(
	"mail_delivery",
	{
		id: text("id").primaryKey(),
		/** Unique: a mail with the same key is queued once (`publish` keys are built from the publication). */
		idempotencyKey: text("idempotency_key").notNull().unique(),
		kind: text("kind").notNull(),
		state: text("state").notNull().default("queued"),
		/** The plugin that sent it; absent for a mail from before this was recorded. */
		sender: text("sender"),
		toAddress: text("to_address").notNull(),
		/** The other addresses that get the mail, and the one answers go to. */
		cc: jsonb("cc").$type<string[]>(),
		replyTo: text("reply_to"),
		subject: text("subject").notNull(),
		/** Kept only while the mail is pending or failed. */
		bodyText: text("body_text"),
		/** Kept only while the mail is pending or failed. */
		bodyHtml: text("body_html"),
		attachments: jsonb("attachments").$type<AttachmentRef[]>(),
		/** The language the mail was written in (the template's, or the caller's). */
		locale: text("locale"),
		/** `public` or `internal` for a publication; absent otherwise. */
		access: text("access"),
		protocolId: text("protocol_id"),
		typeId: text("type_id"),
		/** The instant the protocol was published, as ISO text: part of the key of a publication's mail. */
		publishedAt: text("published_at"),
		/** The person the address belongs to, when it came from the people registry. */
		personId: text("person_id"),
		/** The administrator who asked for a test mail or a retry. */
		requestedBy: text("requested_by"),
		attempts: integer("attempts").notNull().default(0),
		/** The instant a retry may start, as ISO text. */
		nextAttemptAt: text("next_attempt_at"),
		/** The last failure (a reason code for an omitted recipient). */
		lastError: text("last_error"),
		/** ISO instants (UTC, milliseconds), ordered as text. */
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		sentAt: text("sent_at"),
	},
	(table) => [
		index("mail_delivery_state_idx").on(table.state, table.nextAttemptAt),
		index("mail_delivery_created_idx").on(table.createdAt),
		check(
			"mail_delivery_state",
			// raw-sql: a check constraint names the state machine's values, which Drizzle has no helper for.
			sql`${table.state} IN ('queued', 'sending', 'sent', 'failed', 'omitted', 'dry-run')`,
		),
		check(
			"mail_delivery_kind",
			// raw-sql: a check constraint names the kinds of mail, which Drizzle has no helper for.
			sql`${table.kind} IN ('publish', 'send', 'test')`,
		),
	],
);
