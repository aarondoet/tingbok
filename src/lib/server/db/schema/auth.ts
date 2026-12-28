import {
	bigint,
	boolean,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";

/*
 * The tables better-auth owns (#lib/server/auth): users, their sessions, their accounts at the
 * identity provider, short-lived verification values (sign-in state) and the sign-in rate-limit
 * counters, which live here so that every instance counts together. better-auth reads and writes
 * them through its Drizzle adapter, with `Date` values, so their timestamps are plain
 * `timestamptz` columns in `Date` mode rather than the Temporal column types (ADR 0001). App code
 * that reads them converts with #lib/time/interop.ts.
 * Property names are better-auth's field names; column names are snake_case.
 */

const createdAt = () =>
	timestamp("created_at", { withTimezone: true, mode: "date" })
		.notNull()
		.defaultNow();
const updatedAt = () =>
	timestamp("updated_at", { withTimezone: true, mode: "date" })
		.notNull()
		.defaultNow();

/** A person who has signed in at least once. */
export const user = pgTable("user", {
	id: id(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: boolean("email_verified").notNull().default(false),
	image: text("image"),
	/**
	 * The user's language (a canonical BCP 47 tag), set when the account is created from the
	 * language the sign-in was made in, and changed only by the user.
	 */
	locale: text("locale").notNull(),
	/** The provider's `preferred_username`, updated at every sign-in (none when it sends none). */
	username: text("username"),
	createdAt: createdAt(),
	updatedAt: updatedAt(),
});

/** A signed-in browser. The cookie carries `token`; sessions are valid on every instance. */
export const session = pgTable(
	"session",
	{
		id: id(),
		token: text("token").notNull().unique(),
		userId: uuid("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		expiresAt: timestamp("expires_at", {
			withTimezone: true,
			mode: "date",
		}).notNull(),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		/** When the user last signed in again at the provider in this session to confirm a step (auth/confirm.ts). */
		confirmedAt: timestamp("confirmed_at", {
			withTimezone: true,
			mode: "date",
		}),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("session_user_id_idx").on(table.userId)],
);

/**
 * The user's account at the identity provider: its subject (`accountId`) and the tokens, which
 * better-auth stores encrypted. `password` is never set: there is no password sign-in.
 */
export const account = pgTable(
	"account",
	{
		id: id(),
		accountId: text("account_id").notNull(),
		providerId: text("provider_id").notNull(),
		userId: uuid("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		accessToken: text("access_token"),
		refreshToken: text("refresh_token"),
		idToken: text("id_token"),
		accessTokenExpiresAt: timestamp("access_token_expires_at", {
			withTimezone: true,
			mode: "date",
		}),
		refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
			withTimezone: true,
			mode: "date",
		}),
		scope: text("scope"),
		password: text("password"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		index("account_user_id_idx").on(table.userId),
		// One account per subject at a provider.
		uniqueIndex("account_provider_account_key").on(
			table.providerId,
			table.accountId,
		),
	],
);

/** Short-lived values, such as the state of a sign-in in progress. */
export const verification = pgTable(
	"verification",
	{
		id: id(),
		identifier: text("identifier").notNull(),
		value: text("value").notNull(),
		expiresAt: timestamp("expires_at", {
			withTimezone: true,
			mode: "date",
		}).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("verification_identifier_idx").on(table.identifier)],
);

/**
 * better-auth's rate-limit counters (`rateLimit: { storage: "database" }`), one row per client
 * address and path. `last_request` is in epoch milliseconds, as better-auth writes it.
 */
export const rateLimit = pgTable("rate_limit", {
	id: id(),
	key: text("key").notNull().unique(),
	count: integer("count").notNull(),
	lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});
