import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import type { TimezoneContext } from "@tingbok/plugin-sdk";

/*
 * The tables of `builtin:calendar`, in the plugin's own schema.
 *
 * - `account` is an account at a calendar service (CalDAV, or one of another plugin): one per user (`scope` user,
 *   with an owner) or one shared by the instance (`scope` shared). Its secrets are sealed with `ctx.secrets`; the
 *   column never holds the plain text.
 * - `sign_in` is a sign-in at a service that has not come back yet.
 * - `calendar` is a calendar the service reported for an account; `href` is its id there (a URL for CalDAV). `pull` and `push` say what the app may
 *   do with it; the default calendar of a user is the one with `is_default` (owner set, push on).
 * - `source_event` holds what other plugins registered through `upsertEvent`, with the audience and the
 *   time zone context the caller gave. It is a tombstone (`removed`) once `removeEvent` ran.
 *   An event somebody created in one calendar is a `source_event` of this plugin, with `calendar_id` and `created_by`.
 * - `attendee` is somebody an event invites: a person or an address, their answer, and what they were last told.
 * - `link` is one event in one calendar: the object's id at the service and its version, and the hash of what was last pushed.
 * - `task` is the outbox of the pushes: one row per link that must change, written in the transaction of
 *   the change and removed by the push job once it converged. `version` counts the changes, so a newer
 *   change is never removed by an older job.
 * - `kind_setting` is a user's choice for a source kind: on or off, and the calendar its events go to.
 *
 * Timestamps are ISO instants (UTC, milliseconds) and wall-clock values are ISO text, as in the other
 * built-in plugins.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const calendarSchema = pgSchema("plugin_builtin_calendar");

/** The scopes of an account. */
export const ACCOUNT_SCOPES = ["user", "shared"] as const;
export type AccountScope = (typeof ACCOUNT_SCOPES)[number];

/** The states of a link. */
export const LINK_STATES = [
	"synced",
	"externally_modified",
	"cancelled",
] as const;
export type LinkState = (typeof LINK_STATES)[number];

/** The kinds of a task: write the event, or remove it (or cancel it). */
export const TASK_KINDS = ["put", "delete"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const account = calendarSchema.table(
	"account",
	{
		id: text("id").primaryKey(),
		scope: text("scope").notNull(),
		/** The user an account belongs to; absent for a shared account. */
		ownerId: text("owner_id"),
		/** The key of the provider (see `providers.ts`), such as `builtin:calendar/caldav`. */
		provider: text("provider").notNull(),
		label: text("label").notNull(),
		/** What the service knows of the account and people may see, such as its address, by field. */
		values: jsonb("values").$type<Record<string, string>>().notNull(),
		/** Its secrets by field, each sealed with `ctx.secrets` (scope `account:<id>`). */
		secrets: jsonb("secrets").$type<Record<string, string>>().notNull(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		index("calendar_account_owner_idx").on(table.ownerId),
		check(
			"calendar_account_scope",
			// raw-sql: a check constraint names the scope values, which Drizzle has no helper for.
			sql`${table.scope} IN ('user', 'shared')`,
		),
		check(
			"calendar_account_owner",
			// raw-sql: an owner is present exactly for a user's account; Drizzle has no helper for that rule.
			sql`(${table.scope} = 'user') = (${table.ownerId} IS NOT NULL)`,
		),
	],
);

/**
 * A sign-in at the page of a service that has not come back yet: who started it, and what the account will hold. The
 * key is the SHA-256 of the value the service sends back. A row is used once, and only before `expires_at`.
 */
export const signIn = calendarSchema.table(
	"sign_in",
	{
		stateHash: text("state_hash").primaryKey(),
		userId: text("user_id").notNull(),
		scope: text("scope").notNull(),
		provider: text("provider").notNull(),
		/** The account that signs in again; absent for a new one. */
		accountId: text("account_id").references(() => account.id, {
			onDelete: "cascade",
		}),
		label: text("label").notNull(),
		/** The values, the secrets and what the service keeps until the return, sealed (scope `sign-in:<hash>`). */
		sealed: text("sealed").notNull(),
		expiresAt: text("expires_at").notNull(),
	},
	(table) => [index("calendar_sign_in_expires_idx").on(table.expiresAt)],
);

export const calendar = calendarSchema.table(
	"calendar",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => account.id, { onDelete: "cascade" }),
		/** The owner of the account (copied here so a user has at most one default calendar). */
		ownerId: text("owner_id"),
		href: text("href").notNull(),
		displayName: text("display_name").notNull(),
		/** Where the last pull that was applied ended, as its service wrote it down (null: the next one is full). */
		syncToken: text("sync_token"),
		/** When the last pull was applied, as an ISO instant; older mirrors are refreshed on read. */
		pulledAt: text("pulled_at"),
		pull: boolean("pull").notNull().default(false),
		push: boolean("push").notNull().default(false),
		isDefault: boolean("is_default").notNull().default(false),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("calendar_href_idx").on(table.accountId, table.href),
		uniqueIndex("calendar_default_idx")
			.on(table.ownerId)
			.where(
				// raw-sql: a partial index names its predicate in SQL, which Drizzle takes only as a fragment.
				sql`${table.isDefault}`,
			),
		check(
			"calendar_default_push",
			// raw-sql: a default calendar is a user's writable one; Drizzle has no helper for that rule.
			sql`NOT ${table.isDefault} OR (${table.push} AND ${table.ownerId} IS NOT NULL)`,
		),
	],
);

export const sourceEvent = calendarSchema.table(
	"source_event",
	{
		sourceKey: text("source_key").primaryKey(),
		/** The plugin and kind the key names (`<plugin>/<kind>:<id>`). */
		pluginId: text("plugin_id").notNull(),
		kind: text("kind").notNull(),
		/** The event as the caller gave it: wall-clock values as ISO text, no instants. */
		payload: jsonb("payload").notNull(),
		/** The audience (`{ users, groups, everyone, sharedCalendar }`). */
		audience: jsonb("audience").notNull(),
		/** The time zone context the caller passed, sent to `ctx.time.getTimezone` when the event is written. */
		context: jsonb("context").$type<TimezoneContext>(),
		payloadHash: text("payload_hash").notNull(),
		/** Counts the changes of the event (`SEQUENCE` of its calendar text). */
		revision: integer("revision").notNull().default(0),
		/** The calendar of an event that somebody created in it; null for an event of another plugin. */
		calendarId: text("calendar_id").references(() => calendar.id, {
			onDelete: "set null",
		}),
		/** The user who created it, if any. */
		createdBy: text("created_by"),
		/** For a series that began as the later dates of another one: the key of that one. */
		follows: text("follows"),
		/**
		 * The last day the event had before the changes its attendees were not told yet; null once they were. A change can
		 * leave an event without any date to come, and they have to know all the same.
		 */
		pendingUntil: text("pending_until"),
		removed: boolean("removed").notNull().default(false),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		index("calendar_source_kind_idx").on(table.pluginId, table.kind),
		index("calendar_source_creator_idx").on(table.createdBy),
	],
);

/** The answers of an attendee. */
export const REPLIES = ["accepted", "declined", "tentative"] as const;

/**
 * Somebody an event invites. `person_id` or `address` says who. An attendee who is taken off the list keeps the row
 * (`removed`) until they were told. The token of the reply link is found by its hash and kept sealed, so every mail
 * about the event has the same link.
 */
export const attendee = calendarSchema.table(
	"attendee",
	{
		id: text("id").primaryKey(),
		sourceKey: text("source_key")
			.notNull()
			.references(() => sourceEvent.sourceKey, { onDelete: "cascade" }),
		/** The place in the list of the event. */
		position: integer("position").notNull(),
		personId: text("person_id"),
		/** In lower case. */
		address: text("address"),
		name: text("name"),
		reply: text("reply").$type<(typeof REPLIES)[number]>(),
		repliedAt: text("replied_at"),
		tokenHash: text("token_hash").notNull(),
		/** The token, sealed (scope `attendee:<id>`). */
		token: text("token").notNull(),
		/** The hash of what the last mail said; null while there was none, and after one that cancelled. */
		told: text("told"),
		removed: boolean("removed").notNull().default(false),
		createdAt: text("created_at").notNull(),
	},
	(table) => [
		uniqueIndex("calendar_attendee_person_idx").on(
			table.sourceKey,
			table.personId,
		),
		uniqueIndex("calendar_attendee_address_idx").on(
			table.sourceKey,
			table.address,
		),
		uniqueIndex("calendar_attendee_token_idx").on(table.tokenHash),
		index("calendar_attendee_who_idx").on(table.personId),
		check(
			"calendar_attendee_who",
			// raw-sql: an attendee is a person or an address, never both; Drizzle has no helper for that rule.
			sql`(${table.personId} IS NULL) <> (${table.address} IS NULL)`,
		),
		check(
			"calendar_attendee_reply",
			// raw-sql: a check constraint names the replies, which Drizzle has no helper for.
			sql`${table.reply} IN ('accepted', 'declined', 'tentative')`,
		),
	],
);

export const link = calendarSchema.table(
	"link",
	{
		id: text("id").primaryKey(),
		sourceKey: text("source_key")
			.notNull()
			.references(() => sourceEvent.sourceKey),
		calendarId: text("calendar_id")
			.notNull()
			.references(() => calendar.id, { onDelete: "cascade" }),
		uid: text("uid").notNull(),
		href: text("href"),
		etag: text("etag"),
		/** The hash of the calendar text last written, so an unchanged event is not written again. */
		lastPushedHash: text("last_pushed_hash"),
		state: text("state").notNull().default("synced"),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("calendar_link_target_idx").on(
			table.sourceKey,
			table.calendarId,
		),
		check(
			"calendar_link_state",
			// raw-sql: a check constraint names the state values, which Drizzle has no helper for.
			sql`${table.state} IN ('synced', 'externally_modified', 'cancelled')`,
		),
	],
);

export const task = calendarSchema.table(
	"task",
	{
		id: text("id").primaryKey(),
		sourceKey: text("source_key")
			.notNull()
			.references(() => sourceEvent.sourceKey),
		calendarId: text("calendar_id")
			.notNull()
			.references(() => calendar.id, { onDelete: "cascade" }),
		kind: text("kind").notNull(),
		/** Counts the changes of this target; the job removes the row only if it still has the version it did.  */
		version: integer("version").notNull().default(1),
		attempts: integer("attempts").notNull().default(0),
		lastError: text("last_error"),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("calendar_task_target_idx").on(
			table.sourceKey,
			table.calendarId,
		),
		check(
			"calendar_task_kind",
			// raw-sql: a check constraint names the kinds, which Drizzle has no helper for.
			sql`${table.kind} IN ('put', 'delete')`,
		),
	],
);

export const kindSetting = calendarSchema.table(
	"kind_setting",
	{
		userId: text("user_id").notNull(),
		/** The source kind's key (`<plugin>/<kind>`). */
		kindKey: text("kind_key").notNull(),
		enabled: boolean("enabled").notNull(),
		calendarId: text("calendar_id").references(() => calendar.id, {
			onDelete: "set null",
		}),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.kindKey] })],
);

/**
 * A user's feed token: the SHA-256 of the token, never the token itself (it is shown once, when it is created
 * or rotated). One row per user; rotating replaces the row, turning the feed off deletes it.
 */
export const feedToken = calendarSchema.table(
	"feed_token",
	{
		userId: text("user_id").primaryKey(),
		tokenHash: text("token_hash").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(table) => [uniqueIndex("calendar_feed_token_hash_idx").on(table.tokenHash)],
);

/**
 * A mirror of one pulled calendar object, or of one of its occurrences that was overridden (`RECURRENCE-ID`):
 * the `VEVENT` as the server holds it, with its wall-clock start and end and the zone those are in. Pulled
 * events are read-only; the mirror is replaced object by object whenever the server reports a change. Recurring
 * events are expanded at query time from `ical` (see `expand.ts`), so the mirror keeps the master once.
 */
export const calendarEvent = calendarSchema.table(
	"calendar_event",
	{
		id: text("id").primaryKey(),
		calendarId: text("calendar_id")
			.notNull()
			.references(() => calendar.id, { onDelete: "cascade" }),
		/** The object's absolute URL on the server. */
		href: text("href").notNull(),
		/** `""` for the master event of an object, otherwise the `RECURRENCE-ID` text of an override. */
		recurrenceKey: text("recurrence_key").notNull().default(""),
		uid: text("uid").notNull(),
		etag: text("etag"),
		/** The whole object (the iCalendar text the server returned). */
		ical: text("ical").notNull(),
		summary: text("summary").notNull(),
		location: text("location"),
		status: text("status").notNull(),
		allDay: boolean("all_day").notNull(),
		/** The wall-clock start and end (`2026-12-12` or `2026-12-12T18:00:00`), as the event states them. */
		startWall: text("start_wall").notNull(),
		endWall: text("end_wall"),
		/** The zone the wall-clock values are in (an IANA name); absent for a floating or all-day event. */
		tzid: text("tzid"),
		/** Whether the event recurs (has an `RRULE`): such rows are expanded for every range. */
		recurs: boolean("recurs").notNull().default(false),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		uniqueIndex("calendar_event_target_idx").on(
			table.calendarId,
			table.href,
			table.recurrenceKey,
		),
		index("calendar_event_calendar_start_idx").on(
			table.calendarId,
			table.startWall,
		),
	],
);
