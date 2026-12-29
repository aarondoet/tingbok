/*
 * The services, the recordings with their transcripts, the suggestions, and the work that waits for a service. A text
 * or a recording lives until its protocol is published, and 30 days at most (`keeping.ts`). The recordings themselves
 * are files (`audio.ts`). Instants are ISO text in UTC with milliseconds, ordered as text.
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
import type { PartType, Source } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_ai-assist");

export const service = pluginSchema.table("service", {
	/** Another address gets another ID, so that what meeting types allowed for the earlier one does not hold for it. */
	id: text("id").primaryKey(),
	name: text("name").notNull().unique(),
	address: text("address").notNull(),
	/** Sealed by the host (`ctx.secrets`); empty for a service that asks for no key. */
	secret: text("secret").notNull(),
	/** The model that writes texts; empty for none. */
	textModel: text("text_model").notNull(),
	/** The model that hears recordings; empty for none. */
	speechModel: text("speech_model").notNull(),
	/** Whether meeting types may choose it for internal text and for recordings. */
	allowsInternal: boolean("allows_internal").notNull(),
});

/** Who has read the notice of the administrators, and which one: its hash. */
export const confirmation = pluginSchema.table("confirmation", {
	userId: text("user_id").primaryKey(),
	notice: text("notice").notNull(),
	at: text("at").notNull(),
});

export const recording = pluginSchema.table(
	"recording",
	{
		id: text("id").primaryKey(),
		protocolId: text("protocol_id").notNull(),
		typeId: text("type_id").notNull(),
		/** The name and the size of the file, which tell whether somebody goes on with an upload. */
		name: text("name").notNull(),
		size: text("size").notNull(),
		seconds: integer("seconds").notNull(),
		parts: integer("parts").notNull(),
		/** Who uploads it, and confirmed that everybody present agreed. */
		userId: text("user_id").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(table) => [index("recording_protocol").on(table.protocolId)],
);

/** A part that has arrived. Its audio is there until it was heard. */
export const part = pluginSchema.table(
	"part",
	{
		recordingId: text("recording_id")
			.notNull()
			.references(() => recording.id, { onDelete: "cascade" }),
		number: integer("number").notNull(),
		pieces: integer("pieces").notNull(),
		type: text("type").$type<PartType>().notNull(),
		isHeard: boolean("is_heard").notNull().default(false),
	},
	(table) => [primaryKey({ columns: [table.recordingId, table.number] })],
);

export const passage = pluginSchema.table(
	"passage",
	{
		recordingId: text("recording_id").notNull(),
		part: integer("part").notNull(),
		/** The place in the part, from 0. */
		place: integer("place").notNull(),
		/** Seconds from the start of the recording. */
		at: integer("at").notNull(),
		text: text("text").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.recordingId, table.part, table.place] }),
		foreignKey({
			name: "passage_part",
			columns: [table.recordingId, table.part],
			foreignColumns: [part.recordingId, part.number],
		}).onDelete("cascade"),
	],
);

/** The passage at which an agenda item begins. */
export const start = pluginSchema.table(
	"start",
	{
		protocolId: text("protocol_id").notNull(),
		/** The item, by its anchor and its public title: the one or the other may change. */
		anchor: text("anchor").notNull(),
		title: text("title").notNull(),
		recordingId: text("recording_id").notNull(),
		part: integer("part").notNull(),
		place: integer("place").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.anchor] }),
		foreignKey({
			name: "start_passage",
			columns: [table.recordingId, table.part, table.place],
			foreignColumns: [passage.recordingId, passage.part, passage.place],
		}).onDelete("cascade"),
	],
);

/** A text for an agenda item, until somebody accepts or discards it. */
export const suggestion = pluginSchema.table(
	"suggestion",
	{
		id: text("id").primaryKey(),
		protocolId: text("protocol_id").notNull(),
		typeId: text("type_id").notNull(),
		anchor: text("anchor").notNull(),
		title: text("title").notNull(),
		source: text("source").$type<Source>().notNull(),
		/** What is written so far; complete once no task is left. */
		text: text("text").notNull().default(""),
		userId: text("user_id").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(table) => [
		unique("suggestion_item").on(table.protocolId, table.anchor),
		check(
			"suggestion_source",
			// raw-sql: a check constraint has no builder
			sql`${table.source} in ('transcript', 'notes')`,
		),
	],
);

/**
 * Work that waits for a service: to hear a part, to find in a recording where the agenda items begin, or to write a
 * suggestion. It is gone when it is done, and with what it belongs to.
 */
export const task = pluginSchema.table(
	"task",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<TaskKind>().notNull(),
		protocolId: text("protocol_id").notNull(),
		recordingId: text("recording_id").references(() => recording.id, {
			onDelete: "cascade",
		}),
		part: integer("part"),
		suggestionId: text("suggestion_id").references(() => suggestion.id, {
			onDelete: "cascade",
		}),
		/** How many requests of a longer work are done. */
		step: integer("step").notNull().default(0),
		isFailed: boolean("is_failed").notNull().default(false),
		/** The attempts at this step. */
		attempts: integer("attempts").notNull().default(0),
		/** Counts every attempt, so that of two instances one makes it. */
		claims: integer("claims").notNull().default(0),
		/** Before this instant nobody tries again. */
		dueAt: text("due_at").notNull(),
		/** A code (`refusal.ts`), never the text of an error. */
		lastError: text("last_error"),
	},
	(table) => [
		check(
			"task_kind",
			// raw-sql: a check constraint has no builder
			sql`${table.kind} in ('hear', 'assign', 'write')`,
		),
	],
);
export type TaskKind = "hear" | "assign" | "write";

export type StoredService = typeof service.$inferSelect;
export type Recording = typeof recording.$inferSelect;
export type StoredPassage = typeof passage.$inferSelect;
export type Suggestion = typeof suggestion.$inferSelect;
export type Task = typeof task.$inferSelect;
