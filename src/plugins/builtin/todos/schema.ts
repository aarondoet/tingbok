import {
	boolean,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
} from "drizzle-orm/pg-core";
import type { TodoChange, WrittenValues } from "./model.ts";

/*
 * The tables of `builtin:todos`, in the plugin's own schema. The documents and the changes made outside of them
 * are the source of truth (docs/adr/0087-todo-changes-outside-protocols.md): every other table but the reminder
 * log and the issued IDs is a projection, rebuilt per protocol at its compile.
 *
 * Dates are `YYYY-MM-DD` text and instants ISO text, so they sort as written.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const todosSchema = pgSchema("plugin_builtin_todos");

/** The sequence that numbers the todos: `T-1`, `T-2`, … */
export const todoSeq = todosSchema.sequence("todo_seq");

/** The sequence's qualified name, for `nextval` (the migration creates it under this name). */
export const TODO_SEQUENCE = "plugin_builtin_todos.todo_seq";

/** The IDs given out, so that one is known from the moment it is written into a document. */
export const todoIssued = todosSchema.table("todo_issued", {
	id: text("id").primaryKey(),
	protocolId: text("protocol_id").notNull(),
});

/** The protocols that hold todos or references, as far as the projection needs them. */
export const todoProtocol = todosSchema.table("todo_protocol", {
	protocolId: text("protocol_id").primaryKey(),
	typeId: text("type_id").notNull(),
	/** The protocol's wall-clock start (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss`); orders the occurrences. */
	startsAt: text("starts_at").notNull(),
	/** True while the protocol is not published. */
	draft: boolean("draft").notNull(),
	/** When the protocol first became a draft: the anchor of relative reminders. */
	draftedAt: text("drafted_at"),
});

/** A todo's current state: what its occurrences and the changes outside of them add up to. */
export const todo = todosSchema.table(
	"todo",
	{
		id: text("id").primaryKey(),
		/** The meeting type that raised it: the type of its first occurrence. */
		typeId: text("type_id").notNull(),
		originProtocolId: text("origin_protocol_id").notNull(),
		/** The start date of the protocol of the first occurrence. */
		createdOn: text("created_on").notNull(),
		/** True while the origin protocol is not published. */
		draft: boolean("draft").notNull(),
		status: text("status").notNull(),
		start: text("start"),
		due: text("due"),
		since: text("since"),
		/** Handles of people and people groups. */
		assignees: text("assignees").array().notNull(),
		waiting: text("waiting"),
		tags: text("tags").array().notNull(),
		body: text("body").notNull(),
		/** The access of the latest occurrence: `public` or `internal`. */
		access: text("access").notNull(),
	},
	(table) => [
		index("todo_status").on(table.status),
		index("todo_type_id").on(table.typeId),
	],
);

/** What one occurrence (a task line or a `todo` fence) writes itself; a null is inherited. */
export const todoOccurrence = todosSchema.table(
	"todo_occurrence",
	{
		protocolId: text("protocol_id").notNull(),
		/** The place among the protocol's appearances. */
		position: integer("position").notNull(),
		todoId: text("todo_id").notNull(),
		access: text("access").notNull(),
		status: text("status"),
		start: text("start"),
		due: text("due"),
		since: text("since"),
		assignees: text("assignees").array(),
		waiting: text("waiting"),
		/** The one-off reminder; never inherited. */
		remind: text("remind"),
		tags: text("tags").array(),
		body: text("body"),
		/** The instant each value was first seen in the text; null for rows from before these were kept. */
		written: jsonb("written").$type<NonNullable<WrittenValues["written"]>>(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		index("todo_occurrence_todo_id").on(table.todoId),
	],
);

/** The changes made to todos outside of the protocols. */
export const todoChange = todosSchema.table(
	"todo_change",
	{
		id: text("id").primaryKey(),
		todoId: text("todo_id").notNull(),
		/** An instant with milliseconds, so that it sorts as written. */
		at: text("at").notNull(),
		values: jsonb("values").$type<TodoChange>().notNull(),
		/** The protocol and the access of the occurrence that was the latest then: they decide who reads it. */
		protocolId: text("protocol_id").notNull(),
		access: text("access").notNull(),
		/** The account that made it; null for an API key and for a plugin on its own. */
		userId: text("user_id"),
		/** The plugin that made it, when it was not made on the plugin's own pages. */
		pluginId: text("plugin_id"),
	},
	(table) => [
		index("todo_change_todo_id").on(table.todoId),
		index("todo_change_user_id").on(table.userId),
	],
);

/** Every place a todo occurs in a protocol or is referenced. */
export const todoAppearance = todosSchema.table(
	"todo_appearance",
	{
		protocolId: text("protocol_id").notNull(),
		position: integer("position").notNull(),
		todoId: text("todo_id").notNull(),
		/** `occurrence` or `reference`. */
		kind: text("kind").notNull(),
		/** The agenda item it stands under; null before the first one. */
		agendaAnchor: text("agenda_anchor"),
		/** The item's title as anyone may see it. */
		agendaTitle: text("agenda_title"),
		access: text("access").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		index("todo_appearance_todo_id").on(table.todoId),
	],
);

/** The scheduled reminders already queued, so none is sent twice. */
export const todoReminderLog = todosSchema.table(
	"todo_reminder_log",
	{
		todoId: text("todo_id").notNull(),
		/** The due date, or the creation date for a reminder after creation. */
		anchor: text("anchor").notNull(),
		kind: text("kind").notNull(),
		/** `person:<id of the person>`. */
		recipientKey: text("recipient_key").notNull(),
		sentAt: text("sent_at").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.todoId, table.anchor, table.kind, table.recipientKey],
		}),
	],
);
