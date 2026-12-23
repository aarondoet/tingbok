import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	pgSchema,
	primaryKey,
	text,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { instantTz } from "./columns.ts";

/*
 * The tables of `builtin:people`, in the plugin's own schema.
 *
 * - Person ids are `P-<n>` from `person_seq`, the identity namespace `P`, so two instances never
 *   assign the same one.
 * - `handle_claim` is the one namespace of handles over people and groups: its primary key is the
 *   lower-case handle, so a handle exists once, and a trigger keeps a handle from changing (Q20).
 * - There is no foreign key into core tables: `user_id` is validated through `ctx.users`.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const peopleSchema = pgSchema("plugin_builtin_people");
const pgTable = peopleSchema.table;

export const personSeq = peopleSchema.sequence("person_seq");

export const PERSON_KINDS = ["member", "guest", "contact"] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

/** The handle form: lower-case, 1 to 32 characters, letters and digits at both ends. */
export const HANDLE_PATTERN = "^[a-z0-9](?:[a-z0-9._-]{0,30}[a-z0-9])?$";

export const person = pgTable(
	"person",
	{
		id: text("id")
			.primaryKey()
			// raw-sql: `P-<n>` from the plugin's own sequence.
			.default(sql`'P-' || nextval('person_seq')`), // raw-sql: a default or check constraint that Drizzle has no builder for.
		handle: text("handle"),
		displayName: text("display_name").notNull(),
		kind: text("kind", { enum: PERSON_KINDS }).notNull(),
		userId: text("user_id"),
		email: text("email"),
		locale: text("locale"),
		note: text("note"),
		reminders: boolean("reminders").notNull().default(true),
		/** Fields of a member an admin edited by hand: `user.updated` no longer refreshes them. */
		detached: text("detached")
			.array()
			.notNull()
			.default(sql`'{}'`), // raw-sql: a default or check constraint that Drizzle has no builder for.
		mergedInto: text("merged_into"),
		archivedAt: instantTz("archived_at"),
		forgottenAt: instantTz("forgotten_at"),
		createdBy: text("created_by").notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`), // raw-sql: a default or check constraint that Drizzle has no builder for.
	},
	(table) => [
		uniqueIndex("person_user_id").on(table.userId),
		index("person_merged_into").on(table.mergedInto),
		check("person_kind", sql`${table.kind} IN ('member', 'guest', 'contact')`), // raw-sql: a default or check constraint that Drizzle has no builder for.
		check(
			"person_member_has_user",
			sql`${table.kind} <> 'member' OR ${table.userId} IS NOT NULL`, // raw-sql: a default or check constraint that Drizzle has no builder for.
		),
		check(
			"person_not_merged_into_itself",
			sql`${table.mergedInto} IS DISTINCT FROM ${table.id}`, // raw-sql: a default or check constraint that Drizzle has no builder for.
		),
	],
);

export const peopleGroup = pgTable("people_group", {
	id: text("id")
		.primaryKey()
		// raw-sql: uuidv7() is PostgreSQL's native generator.
		.default(sql`uuidv7()::text`), // raw-sql: a default or check constraint that Drizzle has no builder for.
	handle: text("handle").notNull(),
	displayName: text("display_name").notNull(),
	description: text("description"),
	reminders: boolean("reminders").notNull().default(true),
	archivedAt: instantTz("archived_at"),
	createdBy: text("created_by").notNull(),
	createdAt: instantTz("created_at")
		.notNull()
		.default(sql`now()`), // raw-sql: a default or check constraint that Drizzle has no builder for.
});

/** The largest vote weight of a group member. */
export const MAX_WEIGHT = 1_000_000;

export const peopleGroupMember = pgTable(
	"people_group_member",
	{
		groupId: text("group_id")
			.notNull()
			.references(() => peopleGroup.id, { onDelete: "cascade" }),
		personId: text("person_id")
			.notNull()
			.references(() => person.id),
		role: text("role"),
		position: integer("position").notNull().default(0),
		/** The member's vote weight (shares, several votes); absent means 1. */
		weight: integer("weight"),
	},
	(table) => [
		primaryKey({ columns: [table.groupId, table.personId] }),
		index("people_group_member_person").on(table.personId),
		check(
			"people_group_member_weight",
			sql`${table.weight} BETWEEN 1 AND ${sql.raw(String(MAX_WEIGHT))}`, // raw-sql: a default or check constraint that Drizzle has no builder for.
		),
	],
);

/** The handles in use, over people and groups. */
export const handleClaim = pgTable(
	"handle_claim",
	{
		handle: text("handle").primaryKey(),
		ownerKind: text("owner_kind", { enum: ["person", "group"] }).notNull(),
		ownerId: text("owner_id").notNull(),
	},
	(table) => [
		check(
			"handle_claim_form",
			sql`${table.handle} ~ ${sql.raw(`'${HANDLE_PATTERN}'`)}`, // raw-sql: a default or check constraint that Drizzle has no builder for.
		),
	],
);
