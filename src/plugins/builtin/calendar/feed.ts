/*
 * The subscription feed (`webcal://`): a user's feed token, and the iCalendar text of the app-sourced events that
 * user receives. The feed reads the source-event store and the audience rules; it needs no CalDAV account and
 * carries no pulled foreign events. A personal feed holds the events that name the user, one of the user's
 * groups or everyone, for the source kinds the user enabled; shared-calendar events stay in the shared calendar.
 */
import { createHash, randomBytes } from "node:crypto";
import type { PluginDb, TimezoneContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import {
	attendeesFor,
	invitationsOf,
	type InvitedPeople,
} from "./attendees.ts";
import type { IcsEntry } from "./ics.ts";
import { buildICS } from "./ics.ts";
import { feedToken, kindSetting, sourceEvent } from "./schema.ts";
import { normalizeAudience, OWN_KIND_KEY, uidOf } from "./source.ts";
import { icsOf, type StoredPayload } from "./payload.ts";
import type { CalendarAudience } from "./types.ts";

/** What the feed needs from the host and the plugin's settings. */
export interface FeedEnv {
	/** The instance's base URL (its host names the UIDs). */
	baseUrl: string;
	/** Whether a removed event is left in the feed as cancelled, or left out. */
	removeMode(): Promise<"delete" | "cancel">;
	/** The time zone of a source event's context (the same zone its CalDAV copy is written in). */
	zoneOf(context: TimezoneContext | null): Promise<string>;
	/** The ids of the users in any of the given groups (SSO group names). */
	withGroups(groups: readonly string[]): Promise<string[]>;
	/** The registered default of a source kind (`<plugin>/<kind>`). */
	kindDefault(kindKey: string): boolean;
	people: Pick<InvitedPeople, "person" | "personOf" | "userOf">;
}

/** The path of a feed, below the plugin's mount point. */
export const FEED_PATH = "/api/v1/plugins/builtin/calendar/feed";

/** A feed token: 32 random bytes, base64url (43 characters). */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** A source key as a route names it: the plugin, then `<kind>:<id>` (the file name's `.ics` removed). */
const ENTITY_SHAPE = /^[a-z][a-z0-9_-]*:[^/]+$/;

/** A new feed token. Only its hash is stored; the token is shown once. */
export function newFeedToken(): string {
	return randomBytes(32).toString("base64url");
}

/** The hash a feed token is stored as: SHA-256, in hex. */
export function feedTokenHash(token: string): string {
	return createHash("sha256").update(token, "utf8").digest("hex");
}

/** The token a feed file name carries (`<token>.ics`), or undefined when the name is not one. */
export function tokenOfFile(file: string): string | undefined {
	if (!file.endsWith(".ics")) return undefined;
	const token = file.slice(0, -".ics".length);
	return TOKEN_SHAPE.test(token) ? token : undefined;
}

/** The source key a source feed names (`<plugin>/<kind>:<id>`), or undefined when the names are not one. */
export function sourceKeyOfPath(
	plugin: string,
	entity: string,
): string | undefined {
	if (!entity.endsWith(".ics")) return undefined;
	const rest = entity.slice(0, -".ics".length);
	if (!ENTITY_SHAPE.test(rest)) return undefined;
	return `${plugin}/${rest}`;
}

/** The feed's URLs for a token: the HTTPS (or HTTP) address and its `webcal://` twin, for subscribing. */
export function feedUrlsOf(
	baseUrl: string,
	token: string,
): { url: string; webcalUrl: string } {
	const url = `${baseUrl.replace(/\/$/, "")}${FEED_PATH}/${token}.ics`;
	return { url, webcalUrl: url.replace(/^https?:/, "webcal:") };
}

/** The entity tag of a feed body: a strong tag from its SHA-256. */
export function etagOf(body: string): string {
	return `"${createHash("sha256").update(body, "utf8").digest("hex")}"`;
}

/** Whether an `If-None-Match` header names the entity tag (or `*`). */
export function matchesEtag(header: string | null, etag: string): boolean {
	if (header === null) return false;
	return header
		.split(",")
		.map((item) => item.trim().replace(/^W\//, ""))
		.some((item) => item === "*" || item === etag);
}

/** Whether a user receives an event by its audience: named, through a group, or as everyone. */
async function receives(
	userId: string,
	audience: CalendarAudience,
	membersOf: (group: string) => Promise<Set<string>>,
): Promise<boolean> {
	if (audience.everyone === true) return true;
	if (audience.users?.includes(userId) === true) return true;
	for (const group of audience.groups ?? []) {
		if ((await membersOf(group)).has(userId)) return true;
	}
	return false;
}

/**
 * The entries of a user's feed, sorted by source key: every app-sourced event the user receives, and the events of
 * others that invite the user, unless the user declined. With a source key,
 * only that source's entry (empty when the user does not receive it). A removed event is left out, or kept as
 * cancelled, per the instance's removal mode.
 */
export async function feedEntries(
	db: PluginDb,
	env: FeedEnv,
	userId: string,
	sourceKey?: string,
): Promise<IcsEntry[]> {
	const mode = await env.removeMode();
	const rows = await db
		.select()
		.from(sourceEvent)
		.where(
			sourceKey === undefined
				? undefined
				: eq(sourceEvent.sourceKey, sourceKey),
		)
		.orderBy(sourceEvent.sourceKey);
	const settings = await db
		.select()
		.from(kindSetting)
		.where(eq(kindSetting.userId, userId));
	const enabledByKind = new Map(
		settings.map((setting) => [setting.kindKey, setting.enabled]),
	);
	// Each group's members are read once per call, however many events name the group.
	const groups = new Map<string, Promise<Set<string>>>();
	const membersOf = (group: string) => {
		let members = groups.get(group);
		if (members === undefined) {
			members = env.withGroups([group]).then((ids) => new Set(ids));
			groups.set(group, members);
		}
		return members;
	};

	const personId = await env.people.personOf(userId);
	const invitations =
		personId === undefined ? [] : await invitationsOf(db, personId);
	const invited = new Map(
		invitations.map(({ row }) => [row.sourceKey, row.reply]),
	);

	const entries: IcsEntry[] = [];
	for (const row of rows) {
		if (row.removed && mode === "delete") continue;
		const kindKey = `${row.pluginId}/${row.kind}`;
		const enabled = enabledByKind.get(kindKey) ?? env.kindDefault(kindKey);
		if (!enabled) continue;
		const audience = normalizeAudience(row.audience as CalendarAudience);
		const receiving =
			kindKey === OWN_KIND_KEY
				? invited.has(row.sourceKey) &&
					invited.get(row.sourceKey) !== "declined"
				: await receives(userId, audience, membersOf);
		if (!receiving) continue;
		// Only a user who is invited can see the others; see `attendeesFor`.
		const attendees = invited.has(row.sourceKey)
			? await attendeesFor(db, env.people, row, userId)
			: undefined;

		entries.push({
			event: {
				...icsOf(row.payload as StoredPayload),
				sequence: row.revision,
				...(attendees === undefined ? {} : { attendees }),
				uid: uidOf(row.sourceKey, env.baseUrl),
				stamp: Temporal.Instant.from(row.updatedAt),
				...(row.removed ? { status: "CANCELLED" } : {}),
			},
			zone: await env.zoneOf(row.context),
		});
	}
	return entries;
}

/** The complete feed text of a user (or of one source of it), and its entity tag. */
export async function feedBody(
	db: PluginDb,
	env: FeedEnv,
	userId: string,
	sourceKey?: string,
): Promise<{ body: string; etag: string; empty: boolean }> {
	const entries = await feedEntries(db, env, userId, sourceKey);
	const body = buildICS(entries);
	return { body, etag: etagOf(body), empty: entries.length === 0 };
}

/** The user a feed token belongs to, if the token is one that is current. */
export async function userOfToken(
	db: PluginDb,
	token: string,
): Promise<string | undefined> {
	const [row] = await db
		.select({ userId: feedToken.userId })
		.from(feedToken)
		.where(eq(feedToken.tokenHash, feedTokenHash(token)));
	return row?.userId;
}

/** The feed status of a user: whether a feed token exists, and when it was created or rotated. */
export async function feedStatusOf(
	db: PluginDb,
	userId: string,
): Promise<{ active: boolean; createdAt?: string }> {
	const [row] = await db
		.select({ createdAt: feedToken.createdAt })
		.from(feedToken)
		.where(eq(feedToken.userId, userId));
	return row === undefined
		? { active: false }
		: { active: true, createdAt: row.createdAt };
}

/**
 * Creates or rotates a user's feed token: one upsert, so the old token stops working in the same commit. Returns
 * the new token (shown once).
 */
export async function rotateFeedToken(
	db: PluginDb,
	userId: string,
	now: string,
): Promise<string> {
	const token = newFeedToken();
	await db
		.insert(feedToken)
		.values({ userId, tokenHash: feedTokenHash(token), createdAt: now })
		.onConflictDoUpdate({
			target: feedToken.userId,
			set: { tokenHash: feedTokenHash(token), createdAt: now },
		});
	return token;
}

/** Turns a user's feed off: its token stops working at once. */
export async function turnOffFeedToken(
	db: PluginDb,
	userId: string,
): Promise<void> {
	await db.delete(feedToken).where(eq(feedToken.userId, userId));
}
