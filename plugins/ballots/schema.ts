import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	customType,
	foreignKey,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { PluginId } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { BallotOption, Mode, Votes } from "./model.ts";

/*
 * The tables of the plugin (ADR 0079).
 *
 * `ballot` is one vote on one subject, with its counts. `voter` is who may vote in it, fixed when it opens.
 * `named_vote` is what a voter of a named ballot chose. For a secret ballot nothing joins a person to a choice:
 * `voter.issued` says that somebody collected their ballot papers, `spent_token` which papers were used, and the
 * choice is only added to the counts of the ballot. A paper cannot be told from the ones a person collected,
 * because the server signed it blindly (`tokens.ts`). None of these rows carries a time.
 */

export const pluginSchema = pgSchema("plugin_tingbok_ballots");

/** `timestamp with time zone` as `Temporal.Instant` (the connection's session time zone is UTC). */
const instantTz = customType<{ data: Temporal.Instant; driverData: string }>({
	dataType: () => "timestamp with time zone",
	toDriver: (value) => value.toString({ smallestUnit: "microsecond" }),
	fromDriver: (value) => Temporal.Instant.from(value),
});

/** What became of the result of a closed ballot on a motion. */
export type Written = "pending" | "written" | "failed";

const cascade = { onDelete: "cascade" } as const;

export const ballot = pluginSchema.table(
	"ballot",
	{
		id: uuid("id").primaryKey(),
		/** A motion in a protocol, or the subject of another plugin (`subject_plugin`, `subject_ref`). */
		protocolId: text("protocol_id"),
		motionId: text("motion_id"),
		subjectPlugin: text("subject_plugin").$type<PluginId>(),
		subjectRef: text("subject_ref"),
		/** The text put to the vote, as it was when the ballot opened. */
		question: text("question").notNull(),
		mode: text("mode").$type<Mode>().notNull(),
		state: text("state")
			.$type<"open" | "closed" | "cancelled">()
			.notNull()
			.default("open"),
		/** A voter may replace their vote until the ballot closes. Only in a named ballot of another plugin. */
		changeable: boolean("changeable").notNull().default(false),
		/** The category of the motion counts vote weights. */
		weighted: boolean("weighted").notNull().default(false),
		/** The wall-clock time of the vote on the day of the meeting, `HH:mm`. */
		voteTime: text("vote_time"),
		openedAt: instantTz("opened_at").notNull(),
		openedBy: text("opened_by"),
		closesAt: instantTz("closes_at"),
		closedAt: instantTz("closed_at"),
		closedBy: text("closed_by"),
		/** The heads and the weight of everyone who may vote. */
		heads: integer("heads").notNull(),
		weight: bigint("weight", { mode: "number" }).notNull(),
		for: integer("for").notNull().default(0),
		against: integer("against").notNull().default(0),
		abstain: integer("abstain").notNull().default(0),
		/** The counts by weight, `for/against/abstain`. */
		weightedVotes: text("weighted_votes"),
		/** The options another plugin gave, in their order; null for `for`, `against` and `abstain`, counted above. */
		options: jsonb("options").$type<BallotOption[]>(),
		/** The votes on those options, by heads and by weight. In the ballot's one row, as the counts above. */
		optionCounts: jsonb("option_counts").$type<Votes>(),
		optionWeights: jsonb("option_weights").$type<Votes>(),
		/** The key pair of an open secret ballot; the private key is sealed by the host. Both go when it closes. */
		publicKey: text("public_key"),
		sealedKey: text("sealed_key"),
		written: text("written").$type<Written>(),
	},
	(table) => [
		// One open ballot for each subject.
		uniqueIndex("ballot_open_motion")
			.on(table.protocolId, table.motionId)
			.where(sql`${table.state} = 'open'`), // raw-sql: Drizzle has no builder for the condition of a partial index.
		uniqueIndex("ballot_open_subject")
			.on(table.subjectPlugin, table.subjectRef)
			.where(sql`${table.state} = 'open'`), // raw-sql: as above.
		index("ballot_protocol").on(table.protocolId),
		check(
			"ballot_subject",
			sql`(${table.subjectRef} IS NULL) = (${table.protocolId} IS NOT NULL AND ${table.motionId} IS NOT NULL)`, // raw-sql: Drizzle has no builder for the expression of a check constraint.
		),
		check(
			"ballot_options",
			sql`(${table.options} IS NULL) = (${table.optionCounts} IS NULL) AND (${table.options} IS NULL OR ${table.subjectRef} IS NOT NULL)`, // raw-sql: as above.
		),
		check(
			"ballot_changeable",
			sql`NOT ${table.changeable} OR (${table.mode} = 'named' AND ${table.subjectRef} IS NOT NULL)`, // raw-sql: as above.
		),
		check(
			"ballot_mode",
			sql`${table.mode} IN ('counts', 'roll-call', 'named', 'secret')`, // raw-sql: as above.
		),
		check(
			"ballot_state",
			sql`${table.state} IN ('open', 'closed', 'cancelled')`, // raw-sql: as above.
		),
		check(
			"ballot_key",
			sql`(${table.sealedKey} IS NOT NULL) = (${table.mode} = 'secret' AND ${table.state} = 'open')`, // raw-sql: as above.
		),
	],
);

export const voter = pluginSchema.table(
	"voter",
	{
		ballotId: uuid("ballot_id")
			.notNull()
			.references((): AnyPgColumn => ballot.id, cascade),
		personId: text("person_id").notNull(),
		/** The voter and the people they represent, and the weight of all of them. */
		heads: integer("heads").notNull(),
		weight: bigint("weight", { mode: "number" }).notNull(),
		represented: text("represented").array().notNull(),
		/** A digest of the blinded papers this voter collected for a secret ballot; null while they have none. */
		issued: text("issued"),
	},
	(table) => [primaryKey({ columns: [table.ballotId, table.personId] })],
);

export const namedVote = pluginSchema.table(
	"named_vote",
	{
		/** Names the record where the voter must not be named (`datasets.ts`). */
		id: uuid("id").notNull().unique().defaultRandom(),
		ballotId: uuid("ballot_id").notNull(),
		personId: text("person_id").notNull(),
		/** One of the ballot's options (`voteNamed`). */
		option: text("option").notNull(),
		/** The minute taker entered it: only such a vote can be corrected. */
		byEditor: boolean("by_editor").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.ballotId, table.personId] }),
		foreignKey({
			columns: [table.ballotId, table.personId],
			foreignColumns: [voter.ballotId, voter.personId],
		}).onDelete("cascade"),
	],
);

/** The papers that were used in an open secret ballot. Nothing says who used one, or for what. */
export const spentToken = pluginSchema.table(
	"spent_token",
	{
		ballotId: uuid("ballot_id")
			.notNull()
			.references((): AnyPgColumn => ballot.id, cascade),
		token: text("token").notNull(),
	},
	(table) => [primaryKey({ columns: [table.ballotId, table.token] })],
);
