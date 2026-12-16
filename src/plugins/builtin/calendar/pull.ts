/*
 * The pull: reads the changes of a calendar from its server and applies them to the mirror (`calendar_event`).
 *
 * The change set comes from `sync-collection` with the calendar's sync token. A server without it, or one that
 * refuses the token, is answered with a full listing of the ETags (PROPFIND, depth 1) and compared with the mirror.
 * The server is asked outside any transaction; the answer is applied in one short transaction that locks the
 * calendar's row and compares its sync token with the one the answer was asked with, so two instances that pull at
 * once apply one answer and the other finds the token moved on (`stale`).
 */
import { propfind, syncCollection } from "tsdav";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { authOf, currentCopy, type DavConnection, fetchOf } from "./dav.ts";
import { type ParsedEvent, parseObject } from "./expand.ts";
import { account, calendar, calendarEvent, link } from "./schema.ts";
import { hashOf, newId } from "./source.ts";

/** How long a mirror may be read as it is before a reader starts a refresh; also the pull's interval. */
export const PULL_INTERVAL = Temporal.Duration.from({ minutes: 5 });

/** One object the server holds: its absolute URL, its ETag and its iCalendar text. */
export interface PulledObject {
	href: string;
	etag: string | null;
	data: string;
}

/**
 * The answer of one pull. `changed` objects replace the mirror's rows of their URL and `removed` URLs are dropped.
 * A full answer (`listed`) names every object of the calendar, so the mirror rows of any other URL are dropped too.
 * `syncToken` is the token the server gave, when it gave one.
 */
export interface PullAnswer {
	changed: PulledObject[];
	removed: string[];
	listed?: string[];
	syncToken?: string;
}

/** Why a pull did not change the mirror: another instance applied its answer first, or the calendar is gone. */
export type PullOutcome = "applied" | "stale" | "gone" | "skipped";

/** The text of a DAV property: tsdav gives it as text, or as an object that holds the text. */
function textOf(value: unknown): string | undefined {
	if (typeof value === "string") return value;
	if (value !== null && typeof value === "object") {
		for (const key of ["value", "_text"]) {
			const inner = (value as Record<string, unknown>)[key];
			if (typeof inner === "string") return inner;
		}
	}
	return undefined;
}

/** The sync token of a `sync-collection` answer: tsdav keeps the whole multistatus with each response. */
function tokenOf(responses: { raw?: unknown }[]): string | undefined {
	for (const response of responses) {
		const multistatus = (
			response.raw as { multistatus?: { syncToken?: unknown } } | undefined
		)?.multistatus;
		const token = textOf(multistatus?.syncToken);
		if (token !== undefined && token !== "") return token;
	}
	return undefined;
}

/** A DAV href as an absolute URL, relative to the calendar's address. */
function absoluteOf(href: string, calendarHref: string): string {
	return new URL(href, calendarHref).toString();
}

/** Whether an absolute URL names a member of the calendar (an object, not the collection itself). */
function isMember(href: string, calendarHref: string): boolean {
	return !href.endsWith("/") && href !== calendarHref;
}

/** Downloads the text of the given objects, one GET each. An object that vanished meanwhile is left out. */
async function download(
	connection: DavConnection,
	hrefs: string[],
	etags: Map<string, string | null>,
): Promise<PulledObject[]> {
	const out: PulledObject[] = [];
	for (const href of hrefs) {
		const data = await currentCopy(connection, href);
		if (data !== null) out.push({ href, etag: etags.get(href) ?? null, data });
	}
	return out;
}

/**
 * Asks the server what changed since `syncToken` (or for everything, without one), and downloads the changed objects.
 * `known` maps each URL the mirror holds to its ETag; it drives the listing fallback.
 */
export async function fetchChanges(
	connection: DavConnection,
	calendarHref: string,
	syncToken: string | null,
	known: Map<string, string | null>,
): Promise<PullAnswer> {
	const fetch = fetchOf(connection);
	const headers = authOf(connection);
	// The attempts: with the stored token, then (when the server refuses it) without one, which is a full sync.
	const attempts: (string | undefined)[] =
		syncToken === null ? [undefined] : [syncToken, undefined];
	for (const attempt of attempts) {
		let responses: Awaited<ReturnType<typeof syncCollection>>;
		try {
			responses = await syncCollection({
				url: calendarHref,
				props: { getetag: {} },
				syncLevel: 1,
				...(attempt === undefined ? {} : { syncToken: attempt }),
				headers,
				fetch,
			});
		} catch {
			continue;
		}
		if (
			responses.some(
				(response) => response.status >= 400 && response.status !== 404,
			)
		) {
			continue;
		}
		const etags = new Map<string, string | null>();
		const changedHrefs: string[] = [];
		const removed: string[] = [];
		for (const response of responses) {
			if (response.href === undefined) continue;
			const href = absoluteOf(response.href, calendarHref);
			if (!isMember(href, calendarHref)) continue;
			if (response.status === 404) {
				removed.push(href);
				continue;
			}
			etags.set(href, textOf(response.props?.getetag) ?? null);
			changedHrefs.push(href);
		}
		// A full answer (no token asked) lists every member, so the mirror keeps nothing the server did not list.
		const full = attempt === undefined;
		const token = tokenOf(responses);
		return {
			changed: await download(connection, changedHrefs, etags),
			removed,
			...(full ? { listed: changedHrefs } : {}),
			...(token === undefined ? {} : { syncToken: token }),
		};
	}
	return listingAnswer(connection, calendarHref, known);
}

/**
 * The fallback for a server without `sync-collection`: every member and its ETag (PROPFIND, depth 1), compared with
 * the mirror's ETags. A member with a new ETag, or none known, is downloaded; a known URL that is gone is removed.
 */
async function listingAnswer(
	connection: DavConnection,
	calendarHref: string,
	known: Map<string, string | null>,
): Promise<PullAnswer> {
	const answers = await propfind({
		url: calendarHref,
		props: { getetag: {} },
		depth: "1",
		headers: authOf(connection),
		fetch: fetchOf(connection),
	});
	const etags = new Map<string, string | null>();
	for (const response of answers) {
		if (response.href === undefined) continue;
		const href = absoluteOf(response.href, calendarHref);
		if (!isMember(href, calendarHref)) continue;
		etags.set(href, textOf(response.props?.getetag) ?? null);
	}
	const changedHrefs = [...etags.keys()].filter(
		(href) => !known.has(href) || known.get(href) !== etags.get(href),
	);
	return {
		changed: await download(connection, changedHrefs, etags),
		removed: [...known.keys()].filter((href) => !etags.has(href)),
		listed: [...etags.keys()],
	};
}

/** The mirror rows of one object: one per `VEVENT` (the master and each override). An object that does not parse gives none. */
function rowsOf(
	calendarId: string,
	object: PulledObject,
	stamp: string,
): (typeof calendarEvent.$inferInsert)[] {
	let events: ParsedEvent[];
	try {
		events = parseObject(object.data);
	} catch {
		return [];
	}
	return events.map((event) => ({
		id: newId(),
		calendarId,
		href: object.href,
		recurrenceKey: event.recurrenceKey,
		uid: event.uid,
		etag: object.etag,
		ical: object.data,
		summary: event.summary,
		location: event.location ?? null,
		status: event.status,
		allDay: event.allDay,
		startWall: event.startWall,
		endWall: event.endWall ?? null,
		tzid: event.tzid ?? null,
		recurs: event.recurs,
		updatedAt: stamp,
	}));
}

/**
 * Applies one answer to the mirror, in one transaction. The calendar's row is locked, and the answer applies only if
 * the stored sync token still is the one it was asked with (`usedToken`); otherwise another pull got there first.
 * An app-owned event (one with a link) whose server copy has a new ETag is flagged `externally_modified` (an unknown
 * ETag falls back to the content hash against the hash last pushed); the next write of the app overwrites it.
 */
export async function applyPull(
	db: PluginDb,
	env: Pick<PullEnv, "now">,
	calendarId: string,
	usedToken: string | null,
	answer: PullAnswer,
): Promise<PullOutcome> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select()
			.from(calendar)
			.where(eq(calendar.id, calendarId))
			.for("update");
		if (row === undefined) return "gone";
		if ((row.syncToken ?? null) !== usedToken) return "stale";
		const stamp = env.now().toString();
		if (answer.listed !== undefined) {
			// A full answer names every object: anything else the mirror holds is gone.
			await tx
				.delete(calendarEvent)
				.where(
					answer.listed.length === 0
						? eq(calendarEvent.calendarId, calendarId)
						: and(
								eq(calendarEvent.calendarId, calendarId),
								notInArray(calendarEvent.href, answer.listed),
							),
				);
		}
		const dropped = [
			...new Set([
				...answer.removed,
				...answer.changed.map((item) => item.href),
			]),
		];
		if (dropped.length > 0) {
			await tx
				.delete(calendarEvent)
				.where(
					and(
						eq(calendarEvent.calendarId, calendarId),
						inArray(calendarEvent.href, dropped),
					),
				);
		}
		const rows = answer.changed.flatMap((object) =>
			rowsOf(calendarId, object, stamp),
		);
		if (rows.length > 0) await tx.insert(calendarEvent).values(rows);

		const changedByHref = new Map(
			answer.changed.map((item) => [item.href, item]),
		);
		if (changedByHref.size > 0) {
			const links = await tx
				.select()
				.from(link)
				.where(
					and(
						eq(link.calendarId, calendarId),
						inArray(link.href, [...changedByHref.keys()]),
					),
				);
			for (const item of links) {
				if (item.state === "cancelled" || item.href === null) continue;
				const object = changedByHref.get(item.href);
				if (object === undefined) continue;
				const external =
					object.etag !== null && item.etag !== null
						? object.etag !== item.etag
						: hashOf(object.data) !== item.lastPushedHash;
				const state = external ? "externally_modified" : "synced";
				if (state !== item.state) {
					await tx
						.update(link)
						.set({ state, updatedAt: stamp })
						.where(eq(link.id, item.id));
				}
			}
		}

		await tx
			.update(calendar)
			.set({ syncToken: answer.syncToken ?? row.syncToken, pulledAt: stamp })
			.where(eq(calendar.id, calendarId));
		return "applied";
	});
}

/** What a pull needs from the host: the clock, the account's connection, and the queue of the next pull. */
export interface PullEnv {
	now(): Temporal.Instant;
	connectionOf(row: {
		id: string;
		serverUrl: string;
		username: string;
		sealedPassword: string;
	}): DavConnection;
	/** Queues the pull of a calendar at an instant (a keyed job; see `pullKeyOf`). */
	schedule(calendarId: string, at: Temporal.Instant): Promise<void>;
}

/**
 * The key of the pull job of a calendar at a slot. One key per slot: a pull that queues the next one, and every
 * reader that finds the mirror stale, deduplicate on it, so a calendar is pulled once per slot on all instances.
 */
export function pullKeyOf(calendarId: string, at: Temporal.Instant): string {
	const slot = Math.floor(
		at.epochMilliseconds / PULL_INTERVAL.total("milliseconds"),
	);
	return `pull:${calendarId}:${slot}`;
}

/** Whether a mirror is older than the pull interval (or was never pulled). */
export function isStale(
	pulledAt: string | null,
	now: Temporal.Instant,
): boolean {
	if (pulledAt === null) return true;
	return (
		Temporal.Instant.compare(
			Temporal.Instant.from(pulledAt),
			now.subtract(PULL_INTERVAL),
		) < 0
	);
}

/**
 * One pull of a calendar: asks the server for its changes, applies them, and queues the next pull one interval
 * later. A calendar that is no longer pulled, or is gone, ends the chain.
 */
export async function runPull(
	db: PluginDb,
	env: PullEnv,
	calendarId: string,
): Promise<PullOutcome> {
	const [found] = await db
		.select({ row: calendar, owner: account })
		.from(calendar)
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(eq(calendar.id, calendarId));
	if (found === undefined) return "gone";
	const { row, owner } = found;
	if (!row.pull) return "skipped";
	const known = new Map<string, string | null>();
	for (const item of await db
		.select({ href: calendarEvent.href, etag: calendarEvent.etag })
		.from(calendarEvent)
		.where(eq(calendarEvent.calendarId, calendarId))) {
		known.set(item.href, item.etag);
	}
	const answer = await fetchChanges(
		env.connectionOf(owner),
		row.href,
		row.syncToken,
		known,
	);
	const outcome = await applyPull(db, env, calendarId, row.syncToken, answer);
	await env.schedule(calendarId, env.now().add(PULL_INTERVAL));
	return outcome;
}
