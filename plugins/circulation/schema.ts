/*
 * The kinds of resolutions, the resolutions with their voters and files. The votes themselves are in the voting engine
 * (`tingbok:ballots`). Instants are ISO text in UTC, wall-clock times `YYYY-MM-DDTHH:mm`.
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
	unique,
} from "drizzle-orm/pg-core";
import type { KindTerms, Terms } from "./terms.ts";
import type { Counts, Invalid, State } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_circulation");

export const kind = pluginSchema.table(
	"kind",
	{
		id: text("id").primaryKey(),
		typeId: text("type_id").notNull(),
		terms: jsonb("terms").$type<KindTerms>().notNull(),
	},
	(table) => [index("kind_type").on(table.typeId)],
);

/** What the votes came to. */
export interface StoredResult {
	counts: Counts;
	weights?: Counts;
	voters: { heads: number; weight: number };
	reason?: Invalid;
}

export const resolution = pluginSchema.table(
	"resolution",
	{
		id: text("id").primaryKey(),
		/** `R-<number>` everywhere else. */
		number: integer("number").generatedAlwaysAsIdentity().notNull().unique(),
		typeId: text("type_id").notNull(),
		/** The kind of a draft. A kind that is removed takes nothing from a resolution that was started. */
		kindId: text("kind_id").references(() => kind.id, { onDelete: "set null" }),
		title: text("title").notNull(),
		body: text("body").notNull(),
		state: text("state").$type<State>().notNull(),
		/** The published protocol whose minutes it approves. */
		approves: text("approves"),
		deadline: text("deadline").notNull(),
		createdAt: text("created_at").notNull(),
		// From the start of the vote on.
		terms: jsonb("terms").$type<Terms>(),
		timeZone: text("time_zone"),
		startedBy: text("started_by"),
		ballotId: text("ballot_id"),
		// From its end on.
		closedAt: text("closed_at"),
		result: jsonb("result").$type<StoredResult>(),
		motionId: text("motion_id"),
		/** The protocol it was written into. It is written into one only once, unless that one is deleted. */
		insertedIn: text("inserted_in"),
		/** The protocol whose public text records it. */
		recordedIn: text("recorded_in"),
	},
	(table) => [
		index("resolution_type").on(table.typeId, table.state),
		index("resolution_recorded").on(table.recordedIn),
		check(
			"resolution_state",
			// raw-sql: a check constraint has no builder
			sql`${table.state} in ('draft', 'open', 'accepted', 'declined', 'invalid', 'withdrawn')`,
		),
	],
);

export const participant = pluginSchema.table(
	"participant",
	{
		id: text("id").primaryKey(),
		resolutionId: text("resolution_id")
			.notNull()
			.references(() => resolution.id, { onDelete: "cascade" }),
		/** The person as the voting engine knows them. */
		personId: text("person_id").notNull(),
		/** The person they are now, after people were merged. */
		currentId: text("current_id").notNull(),
		weight: doublePrecision("weight").notNull(),
		/** The personal link of somebody without an account: sealed by the host, and as a hash to find it by. */
		token: text("token"),
		tokenHash: text("token_hash").unique(),
		/** The vote came through the personal link. */
		viaLink: boolean("via_link").notNull().default(false),
		comment: text("comment"),
	},
	(table) => [
		unique("participant_once").on(table.resolutionId, table.personId),
		index("participant_current").on(table.currentId),
	],
);

export const file = pluginSchema.table(
	"file",
	{
		id: text("id").primaryKey(),
		resolutionId: text("resolution_id")
			.notNull()
			.references(() => resolution.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		size: integer("size").notNull(),
	},
	(table) => [index("file_resolution").on(table.resolutionId)],
);

export type Kind = typeof kind.$inferSelect;
export type Resolution = typeof resolution.$inferSelect;
export type Participant = typeof participant.$inferSelect;
export type StoredFile = typeof file.$inferSelect;
