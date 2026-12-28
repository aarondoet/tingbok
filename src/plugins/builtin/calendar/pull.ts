/*
 * The pull: reads the changes of a calendar from its service and applies them to the mirror (`calendar_event`).
 *
 * The service is asked outside any transaction; the answer is applied in one short transaction that locks the
 * calendar's row and compares its sync token with the one the answer was asked with, so two instances that pull at
 * once apply one answer and the other finds the token moved on (`stale`).
 */
import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { type ParsedEvent, parseObject } from "./expand.ts";
import { buildIcs } from "./ics.ts";
import { connect, type ProviderEnv } from "./providers.ts";
import { account, calendar, calendarEvent, link } from "./schema.ts";
import { icsOf, payloadOf } from "./payload.ts";
import { hashOf, newId } from "./source.ts";
import type { CalendarServiceEvent } from "./types.ts";

/** How long a mirror may be read as it is before a reader starts a refresh; also the pull's interval. */
export const PULL_INTERVAL = Temporal.Duration.from({ minutes: 5 });

/** One event the service holds: its id (for CalDAV its URL), its version (the ETag) and its iCalendar text. */
export interface PulledObject {
	href: string;
	etag: string | null;
	data: string;
	/** The text is not the service's own but made from what it reported, so it never equals a pushed one. */
	made?: boolean;
}

/** An event as the service reported it, with its iCalendar text, which is made here when it gave none. */
export function pulledOf(
	reported: CalendarServiceEvent,
	stamp: Temporal.Instant,
): PulledObject {
	const base = { href: reported.id, etag: reported.version ?? null };
	if ("ics" in reported) return { ...base, data: reported.ics };
	const { uid, event, timeZone } = reported;
	const data = buildIcs({ ...icsOf(payloadOf(event)), uid, stamp }, timeZone);
	return { ...base, data, made: true };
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

/** The mirror rows of one object: one per `VEVENT` (the master and each override). An object that does not parse gives none. */
export function rowsOf(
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
			// Only links with a URL (the `IN` drops the rest) that are not cancelled, and whose object changed.
			const links = await tx
				.select()
				.from(link)
				.where(
					and(
						eq(link.calendarId, calendarId),
						ne(link.state, "cancelled"),
						inArray(link.href, [...changedByHref.keys()]),
					),
				);
			for (const item of links) {
				const object = changedByHref.get(item.href as string) as PulledObject;
				const external =
					object.etag !== null && item.etag !== null
						? object.etag !== item.etag
						: object.made !== true &&
							hashOf(object.data) !== item.lastPushedHash;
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

/** What a pull needs from the host: the clock, the services, and the queue of the next pull. */
export interface PullEnv extends ProviderEnv {
	now(): Temporal.Instant;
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
 * later. A calendar that is no longer pulled, or is gone, ends the chain; so does one whose service is switched off,
 * until somebody reads it again.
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
	if (!row.pull || env.providerOf(owner.provider) === undefined) {
		return "skipped";
	}
	const known = new Map<string, string | undefined>();
	for (const item of await db
		.select({ href: calendarEvent.href, etag: calendarEvent.etag })
		.from(calendarEvent)
		.where(eq(calendarEvent.calendarId, calendarId))) {
		known.set(item.href, item.etag ?? undefined);
	}
	const changes = await connect(db, env, owner).call((provider, opened) =>
		provider.changes(opened, {
			calendarId: row.href,
			...(row.syncToken === null ? {} : { cursor: row.syncToken }),
			known,
		}),
	);
	const outcome = await applyPull(db, env, calendarId, row.syncToken, {
		changed: changes.changed.map((event) => pulledOf(event, env.now())),
		removed: changes.removed,
		...(changes.all === undefined ? {} : { listed: changes.all }),
		...(changes.cursor === undefined ? {} : { syncToken: changes.cursor }),
	});
	await env.schedule(calendarId, env.now().add(PULL_INTERVAL));
	return outcome;
}
