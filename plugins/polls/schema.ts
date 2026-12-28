/*
 * The polls with the people who are asked and what they answered. The votes of an anonymous poll are in the voting
 * engine (`tingbok:ballots`). Instants are ISO text in UTC, wall-clock times `YYYY-MM-DDTHH:mm`.
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	jsonb,
	pgSchema,
	text,
} from "drizzle-orm/pg-core";
import type { Answers, Kind, PollOption, Target } from "./types.ts";

export const pluginSchema = pgSchema("plugin_tingbok_polls");

/** What became of a chosen date. */
export interface Outcome {
	as: Target;
	protocolId?: string;
	/** The key of the calendar event. */
	event?: string;
}

export const poll = pluginSchema.table(
	"poll",
	{
		id: text("id").primaryKey(),
		kind: text("kind").$type<Kind>().notNull(),
		title: text("title").notNull(),
		body: text("body").notNull(),
		/** The account that started the poll and runs it. */
		ownerId: text("owner_id").notNull(),
		options: jsonb("options").$type<PollOption[]>().notNull(),
		timeZone: text("time_zone").notNull(),
		/** The votes are secret: they are in the voting engine. */
		anonymous: boolean("anonymous").notNull(),
		/** Somebody may choose more than one option of a question. */
		multiple: boolean("multiple").notNull(),
		/** Everybody who is asked sees who answered what. */
		open: boolean("open").notNull(),
		deadline: text("deadline"),
		createdAt: text("created_at").notNull(),
		/** The link for everybody: sealed by the host, and as a hash to find it by. */
		token: text("token"),
		tokenHash: text("token_hash").unique(),
		ballotId: text("ballot_id"),
		endedAt: text("ended_at"),
		/** How often each option of an anonymous poll was chosen, once it is over. */
		counts: jsonb("counts").$type<Record<string, number>>(),
		/** The id of the option that was chosen in the end. */
		chosen: text("chosen"),
		outcome: jsonb("outcome").$type<Outcome>(),
	},
	(table) => [
		index("poll_owner").on(table.ownerId),
		check(
			"poll_kind",
			// raw-sql: a check constraint has no builder
			sql`${table.kind} in ('dates', 'question')`,
		),
		check(
			"poll_anonymous",
			// raw-sql: a check constraint has no builder
			sql`not ${table.anonymous} or (${table.kind} = 'question' and not ${table.multiple} and not ${table.open} and ${table.tokenHash} is null)`,
		),
	],
);

export const participant = pluginSchema.table(
	"participant",
	{
		/** Also what the voting engine knows them by. */
		id: text("id").primaryKey(),
		pollId: text("poll_id")
			.notNull()
			.references(() => poll.id, { onDelete: "cascade" }),
		/** Somebody of the people directory. */
		personId: text("person_id"),
		/** Somebody else who was invited by mail. */
		address: text("address"),
		/** The name given for the address, or the one somebody entered who came through the shared link. */
		name: text("name"),
		/** The personal link of somebody without an account: sealed by the host, and as a hash to find it by. */
		token: text("token"),
		tokenHash: text("token_hash").unique(),
		/** They came through the shared link, so nobody knows who they are. */
		viaLink: boolean("via_link").notNull().default(false),
		answers: jsonb("answers").$type<Answers>(),
	},
	(table) => [
		index("participant_poll").on(table.pollId),
		index("participant_person").on(table.personId),
	],
);

export type Poll = typeof poll.$inferSelect;
export type Participant = typeof participant.$inferSelect;
