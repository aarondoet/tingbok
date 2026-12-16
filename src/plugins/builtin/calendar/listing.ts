/*
 * Reading events: the occurrences of the calendars in a range, from the mirror (`calendar_event`), expanded for the
 * range. A reader never waits for the server: a mirror older than the pull interval is read as it is, and its
 * calendar's pull is queued (stale-while-revalidate).
 *
 * Privacy: a user's own calendar is read only for that user. A shared calendar is read by anyone who may see the
 * calendars, and only shared calendars may appear where nobody is named (a protocol's block, a public page).
 */
import { and, eq, inArray, lte, or } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { occurrencesOf, rangeOf } from "./expand.ts";
import { isStale } from "./pull.ts";
import { account, calendar, calendarEvent, link } from "./schema.ts";

/** What a listing needs from the host: the instance's zone for a reader, and the queue of a refresh. */
export interface ListingEnv {
	now(): Temporal.Instant;
	/** The zone a reader's wall-clock values are shown in (the user's, else the instance's). */
	zoneOf(userId: string | undefined): Promise<string>;
	/** Queues the pull of a calendar now (a refresh of a stale mirror). */
	refresh(calendarId: string): Promise<void>;
}

/** One event occurrence as a reader sees it. */
export interface EventOccurrence {
	/** Stable for the occurrence: the mirror row and its wall-clock start. */
	id: string;
	calendarId: string;
	href: string;
	title: string;
	/** The wall-clock start and end, as the event states them (a date for an all-day event). */
	start: string;
	end?: string;
	allDay: boolean;
	/** The instants the occurrence covers, in ISO text (UTC). */
	startsAt: string;
	endsAt: string;
	calendar: { id: string; name: string; scope: "user" | "shared" };
	/** Changed in the calendar and overwritten by the app (an app-owned event whose server copy changed). */
	flagged: boolean;
}

/** The calendars to read and the range: an instant range, `[from, to)`. */
export interface ListingQuery {
	/** The reader; required to read a user's own calendar. */
	userId?: string;
	calendarIds: string[];
	from: Temporal.Instant;
	to: Temporal.Instant;
}

/** The error a calendar the reader may not see gets: the same as a calendar that does not exist. */
export const CALENDAR_NOT_FOUND = "calendar-not-found";

/** The date text that bounds a range: the last day it reaches, in the reader's zone. */
function lastDayOf(to: Temporal.Instant, zone: string): string {
	return to.toZonedDateTimeISO(zone).toPlainDate().toString();
}

/** Whether a range overlaps an occurrence: it starts before the range ends and ends after the range begins. */
function overlaps(
	range: { start: Temporal.Instant; end: Temporal.Instant },
	query: Pick<ListingQuery, "from" | "to">,
): boolean {
	if (Temporal.Instant.compare(range.start, query.to) >= 0) return false;
	if (Temporal.Instant.compare(range.end, query.from) > 0) return true;
	// A zero-length event counts when it starts inside the range.
	return (
		Temporal.Instant.compare(range.start, query.from) >= 0 &&
		range.start.equals(range.end)
	);
}

/**
 * The occurrences of the given calendars in the range, in start order. A calendar the reader may not see (another
 * user's, or one that does not exist) makes the whole query fail with `calendar-not-found`.
 */
export async function listEventsFor(
	db: PluginDb,
	env: ListingEnv,
	query: ListingQuery,
): Promise<EventOccurrence[]> {
	if (query.calendarIds.length === 0) return [];
	const found = await db
		.select({ row: calendar, scope: account.scope, ownerId: account.ownerId })
		.from(calendar)
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(inArray(calendar.id, query.calendarIds));
	const unique = new Set(query.calendarIds);
	if (found.length !== unique.size) throw new Error(CALENDAR_NOT_FOUND);
	for (const item of found) {
		if (item.ownerId !== null && item.ownerId !== query.userId) {
			throw new Error(CALENDAR_NOT_FOUND);
		}
	}
	const zone = await env.zoneOf(query.userId);
	const now = env.now();
	for (const item of found) {
		if (item.row.pull && isStale(item.row.pulledAt, now)) {
			await env.refresh(item.row.id);
		}
	}
	const titles = new Map(
		found.map((item) => [
			item.row.id,
			{
				name: item.row.displayName,
				scope: item.scope as "user" | "shared",
			},
		]),
	);
	const lastDay = lastDayOf(query.to, zone);
	const rows = await db
		.select()
		.from(calendarEvent)
		.where(
			and(
				inArray(calendarEvent.calendarId, [...unique]),
				or(
					eq(calendarEvent.recurs, true),
					// A start on the last day of the range, at any time, still overlaps it.
					lte(calendarEvent.startWall, `${lastDay}T23:59:59`),
				),
			),
		);
	const flagged = new Set(
		(
			await db
				.select({ calendarId: link.calendarId, href: link.href })
				.from(link)
				.where(
					and(
						inArray(link.calendarId, [...unique]),
						eq(link.state, "externally_modified"),
					),
				)
		).map((item) => `${item.calendarId}|${item.href}`),
	);
	// An override replaces one occurrence of its master: that occurrence is left to the override's own row.
	const overridden = new Map<string, Set<string>>();
	for (const row of rows) {
		if (row.recurrenceKey === "") continue;
		const key = `${row.calendarId}|${row.href}`;
		const set = overridden.get(key) ?? new Set<string>();
		set.add(row.recurrenceKey);
		overridden.set(key, set);
	}
	const out: EventOccurrence[] = [];
	for (const row of rows) {
		const key = `${row.calendarId}|${row.href}`;
		const occurrences = occurrencesOf(
			row.ical,
			{
				uid: row.uid,
				recurrenceKey: row.recurrenceKey,
				summary: row.summary,
				status: row.status as "confirmed" | "tentative" | "cancelled",
				allDay: row.allDay,
				startWall: row.startWall,
				...(row.endWall === null ? {} : { endWall: row.endWall }),
				recurs: row.recurs,
			},
			lastDay,
		);
		// An override names the occurrence it replaces, so the master drops that occurrence.
		const replaced = row.recurrenceKey === "" ? overridden.get(key) : undefined;
		const kept = occurrences.filter(
			(occurrence) => !replaced?.has(occurrence.startWall),
		);
		const label = titles.get(row.calendarId);
		if (label === undefined) continue;
		for (const occurrence of kept) {
			const range = rangeOf(
				occurrence,
				{
					allDay: row.allDay,
					...(row.tzid === null ? {} : { tzid: row.tzid }),
				},
				zone,
			);
			if (!overlaps(range, query)) continue;
			out.push({
				id: `${row.id}|${occurrence.startWall}`,
				calendarId: row.calendarId,
				href: row.href,
				title: row.summary,
				start: occurrence.startWall,
				...(occurrence.endWall === undefined
					? {}
					: { end: occurrence.endWall }),
				allDay: row.allDay,
				startsAt: range.start.toString(),
				endsAt: range.end.toString(),
				calendar: { id: row.calendarId, ...label },
				flagged: flagged.has(`${row.calendarId}|${row.href}`),
			});
		}
	}
	out.sort((a, b) =>
		a.startsAt < b.startsAt
			? -1
			: a.startsAt > b.startsAt
				? 1
				: a.id.localeCompare(b.id),
	);
	return out;
}
