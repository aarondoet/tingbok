import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgTable,
	primaryKey,
	text,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";

/*
 * The users' groups at the identity provider (#lib/server/auth/groups.ts): a snapshot per user,
 * replaced at every sign-in and refresh. Group names are used verbatim (case-sensitive, never
 * normalised). These tables hold no roles or grants: access follows from the groups alone.
 */

/** Every group the provider has sent for any user. */
// raw-sql: `now()` as the defaults of the instants (the custom column type has no defaultNow()),
// and a check constraint on the source, which Drizzle expresses as SQL.
export const group = pgTable(
	"group",
	{
		id: id(),
		name: text("name").notNull().unique(),
		/** Where the group comes from: `sso` (the provider's groups claim). */
		source: text("source").notNull().default("sso"),
		firstSeenAt: instantTz("first_seen_at")
			.notNull()
			.default(sql`now()`),
		lastSeenAt: instantTz("last_seen_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [check("group_source", sql`${table.source} = 'sso'`)],
);

/** The current snapshot: the groups each user is in. */
export const userGroup = pgTable(
	"user_group",
	{
		userId: uuid("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		groupId: uuid("group_id")
			.notNull()
			.references(() => group.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.groupId] }),
		index("user_group_group_id_idx").on(table.groupId),
	],
);

/**
 * The state of each user's snapshot. `refreshed_at`: when it was last synced with the provider
 * successfully (null: never). Once it is older than the refresh interval, one request claims the
 * refresh by a compare-and-set that sets `refreshing_until` (a lease that ends on its own if the
 * instance dies); after a failed attempt, `retry_after` holds further attempts back.
 */
export const userGroupSync = pgTable("user_group_sync", {
	userId: uuid("user_id")
		.primaryKey()
		.references(() => user.id, { onDelete: "cascade" }),
	refreshedAt: instantTz("refreshed_at"),
	refreshingUntil: instantTz("refreshing_until"),
	/** Set with the lease: a refresh that may have redeemed the refresh token and not released it. */
	redeemingSince: instantTz("redeeming_since"),
	retryAfter: instantTz("retry_after"),
});
