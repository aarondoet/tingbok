/*
 * The channels and the messages of the plugin. A message is written before it is sent, once for each channel and
 * occasion, so that an event that is delivered twice, or to two instances, is announced once. Instants are ISO text
 * in UTC with milliseconds, ordered as text.
 */
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	pgSchema,
	text,
	unique,
} from "drizzle-orm/pg-core";
import type { Kind, Occasion, State } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_chat");

export const channel = pluginSchema.table(
	"channel",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull().unique(),
		kind: text("kind").$type<Kind>().notNull(),
		/** Sealed by the host (`ctx.secrets`): whoever knows the address can post to the channel. */
		address: text("address").notNull(),
		/** Which of the services stored in an Apprise API get the messages; empty for all. */
		tag: text("tag").notNull(),
		/** The language of the messages. */
		locale: text("locale").notNull(),
	},
	(table) => [
		check(
			"channel_kind",
			// raw-sql: a check constraint has no builder
			sql`${table.kind} in ('slack', 'apprise')`,
		),
	],
);

export const message = pluginSchema.table(
	"message",
	{
		id: text("id").primaryKey(),
		/** Names the occasion, such as the ID of an event. */
		occasionKey: text("occasion_key").notNull(),
		channelId: text("channel_id")
			.notNull()
			.references(() => channel.id, { onDelete: "cascade" }),
		occasion: text("occasion").$type<Occasion>().notNull(),
		state: text("state").$type<State>().notNull(),
		/** Kept while the message can still be sent, and removed afterwards. */
		body: text("body"),
		attempts: integer("attempts").notNull(),
		/** Before this instant nobody tries again. */
		dueAt: text("due_at").notNull(),
		/** A code (`services.ts`), never the text of an error: that could hold the address. */
		lastError: text("last_error"),
		createdAt: text("created_at").notNull(),
	},
	(table) => [
		unique("message_once").on(table.channelId, table.occasionKey),
		index("message_created").on(table.createdAt),
		check(
			"message_state",
			// raw-sql: a check constraint has no builder
			sql`${table.state} in ('queued', 'sent', 'failed', 'refused')`,
		),
	],
);

export type Channel = typeof channel.$inferSelect;
export type Message = typeof message.$inferSelect;
