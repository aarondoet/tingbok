import {
	boolean,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	unique,
} from "drizzle-orm/pg-core";
import type { Votes } from "./block.ts";

/*
 * The tables of `builtin:motions`, in the plugin's own schema. The documents and the motions decided outside of
 * them are the source of truth: every other table but the issued IDs is a projection, rebuilt per protocol at its
 * compile.
 *
 * Dates are `YYYY-MM-DD` text and wall-clock starts ISO text, so they sort as written.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const motionsSchema = pgSchema("plugin_builtin_motions");

/** The sequence that numbers the motions: `M-1`, `M-2`, … */
export const motionSeq = motionsSchema.sequence("motion_seq");

/** The sequence's qualified name, for `nextval` (the migration creates it under this name). */
export const MOTION_SEQUENCE = "plugin_builtin_motions.motion_seq";

/** The IDs given out, so that one is known from the moment it is written into a document. */
export const motionIssued = motionsSchema.table("motion_issued", {
	id: text("id").primaryKey(),
	/** Null for a motion that was decided outside of a protocol. */
	protocolId: text("protocol_id"),
});

/** The protocols that hold motions or references, as far as the projection needs them. */
export const motionProtocol = motionsSchema.table("motion_protocol", {
	protocolId: text("protocol_id").primaryKey(),
	typeId: text("type_id").notNull(),
	/** The protocol's wall-clock start; orders the occurrences. */
	startsAt: text("starts_at").notNull(),
	/** True while the protocol is not published. */
	draft: boolean("draft").notNull(),
});

/** A motion's current state: what its occurrences add up to. */
export const motion = motionsSchema.table(
	"motion",
	{
		id: text("id").primaryKey(),
		/** The meeting type that raised it: the type of its first occurrence. */
		typeId: text("type_id").notNull(),
		/** The protocol of the first occurrence; null for a motion decided outside of a protocol. */
		originProtocolId: text("origin_protocol_id"),
		/** The start date of the protocol of the first occurrence, or the day of the decision outside of one. */
		createdOn: text("created_on").notNull(),
		/** True while the origin protocol, or the one that records it, is not published. */
		draft: boolean("draft").notNull(),
		/** Null while it is undecided. */
		status: text("status"),
		rationale: text("rationale"),
		votes: jsonb("votes").$type<Votes>(),
		category: text("category"),
		/** `category`, else the default of the type of the latest occurrence. */
		effectiveCategory: text("effective_category"),
		/** The meeting type of the latest occurrence, whose default category applies. */
		categoryTypeId: text("category_type_id").notNull(),
		/** Handles or names, as written. */
		proposers: text("proposers").array().notNull(),
		tags: text("tags").array().notNull(),
		body: text("body").notNull(),
	},
	(table) => [
		index("motion_status").on(table.status),
		index("motion_type_id").on(table.typeId),
	],
);

/** What one occurrence (a `motion` or `decision` block) writes itself; a null is inherited. */
export const motionOccurrence = motionsSchema.table(
	"motion_occurrence",
	{
		protocolId: text("protocol_id").notNull(),
		/** The place among the protocol's appearances. */
		position: integer("position").notNull(),
		motionId: text("motion_id").notNull(),
		access: text("access").notNull(),
		status: text("status"),
		rationale: text("rationale"),
		votes: jsonb("votes").$type<Votes>(),
		category: text("category"),
		proposers: text("proposers").array(),
		tags: text("tags").array(),
		body: text("body"),
	},
	(table) => [
		primaryKey({ columns: [table.protocolId, table.position] }),
		index("motion_occurrence_motion_id").on(table.motionId),
	],
);

/** The motions that were decided outside of a protocol, as another plugin wrote them. */
export const motionOutside = motionsSchema.table(
	"motion_outside",
	{
		motionId: text("motion_id").primaryKey(),
		/** The plugin that made it and what that plugin calls it, so that making it twice gives one motion. */
		pluginId: text("plugin_id").notNull(),
		key: text("key").notNull(),
		typeId: text("type_id").notNull(),
		/** The wall-clock time of the decision (`YYYY-MM-DDTHH:mm:ss`). */
		decidedAt: text("decided_at").notNull(),
		status: text("status").notNull(),
		rationale: text("rationale"),
		votes: jsonb("votes").$type<Votes>(),
		category: text("category"),
		proposers: text("proposers").array(),
		tags: text("tags").array(),
		body: text("body").notNull(),
		/** The protocol whose text records it: once it is published, its readers see the motion. */
		recordedIn: text("recorded_in"),
	},
	(table) => [
		unique("motion_outside_key").on(table.pluginId, table.key),
		index("motion_outside_recorded_in").on(table.recordedIn),
	],
);

/** Every place a motion occurs in a protocol or is referenced. */
export const motionAppearance = motionsSchema.table(
	"motion_appearance",
	{
		protocolId: text("protocol_id").notNull(),
		position: integer("position").notNull(),
		motionId: text("motion_id").notNull(),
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
		index("motion_appearance_motion_id").on(table.motionId),
	],
);
