/*
 * Reading events: the occurrences of the calendars in a range, from the mirror (`calendar_event`), expanded for the
 * range. A reader never waits for the server: a mirror older than the pull interval is read as it is, and its
 * calendar's pull is queued (stale-while-revalidate).
 *
 * Privacy: a user's own calendar is read only for that user. A shared calendar is read by anyone who may see the
 * calendars, and only shared calendars may appear where nobody is named (a protocol's block, a public page).
 */
import { and, eq, inArray, lte, or } from "drizzle-orm";
import { ActionAbort, type PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { occurrencesOf, rangeOf } from "./expand.ts";
import { isStale } from "./pull.ts";
import { account, calendar, calendarEvent, link } from "./schema.ts";

/** What a listing needs from the host: the zone a reader's wall-clock values are shown in, and the queue of a refresh. */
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
	/** The wall-clock start and end in the zone of the reader (a date for an all-day event). */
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

/** The date text that bounds a range: the last day it reaches, in the reader's zone. */
function lastDayOf(to: Temporal.Instant, zone: string): string {
	return to.toZonedDateTimeISO(zone).toPlainDate().toString();
}

/**
 * Whether an occurrence's instant range overlaps `[from, to)`: it starts before the range ends and ends after the
 * range begins. A zero-length occurrence counts when it starts inside the range.
 */
export function overlaps(
	range: { start: Temporal.Instant; end: Temporal.Instant },
	query: Pick<ListingQuery, "from" | "to">,
): boolean {
	if (Temporal.Instant.compare(range.start, query.to) >= 0) return false;
	if (Temporal.Instant.compare(range.end, query.from) > 0) return true;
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
	const unique = [...new Set(query.calendarIds)];
	const found = await db
		.select({ row: calendar, scope: account.scope, ownerId: account.ownerId })
		.from(calendar)
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(inArray(calendar.id, unique));
	const refused = found.some(
		(item) => item.ownerId !== null && item.ownerId !== query.userId,
	);
	if (found.length !== unique.length || refused) {
		throw new ActionAbort(m.error_calendar_not_found);
	}
	const zone = await env.zoneOf(query.userId);
	const now = env.now();
	for (const item of found) {
		if (item.row.pull && isStale(item.row.pulledAt, now)) {
			await env.refresh(item.row.id);
		}
	}
	const lastDay = lastDayOf(query.to, zone);
	// A row of the mirror with its calendar's name and scope; an event that starts after the range's last day never
	// overlaps it, so only recurring events and those that start up to that day are read.
	const rows = await db
		.select({
			event: calendarEvent,
			name: calendar.displayName,
			scope: account.scope,
		})
		.from(calendarEvent)
		.innerJoin(calendar, eq(calendar.id, calendarEvent.calendarId))
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(
			and(
				inArray(calendarEvent.calendarId, unique),
				or(
					eq(calendarEvent.recurs, true),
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
						inArray(link.calendarId, unique),
						eq(link.state, "externally_modified"),
					),
				)
		).map((item) => `${item.calendarId}|${item.href}`),
	);
	// An override replaces one occurrence of its master: the master's occurrence at that start is left out.
	const overridden = new Set(
		rows
			.filter(({ event }) => event.recurrenceKey !== "")
			.map(
				({ event }) =>
					`${event.calendarId}|${event.href}|${event.recurrenceKey}`,
			),
	);
	const out: EventOccurrence[] = [];
	for (const { event, name, scope } of rows) {
		const occurrences = occurrencesOf(
			event.ical,
			{
				uid: event.uid,
				recurrenceKey: event.recurrenceKey,
				summary: event.summary,
				status: event.status as "confirmed" | "tentative" | "cancelled",
				allDay: event.allDay,
				startWall: event.startWall,
				...(event.endWall === null ? {} : { endWall: event.endWall }),
				recurs: event.recurs,
			},
			lastDay,
		).filter(
			(occurrence) =>
				event.recurrenceKey !== "" ||
				!overridden.has(
					`${event.calendarId}|${event.href}|${occurrence.startWall}`,
				),
		);
		for (const occurrence of occurrences) {
			const range = rangeOf(
				occurrence,
				{
					allDay: event.allDay,
					...(event.tzid === null ? {} : { tzid: event.tzid }),
				},
				zone,
			);
			if (!overlaps(range, query)) continue;
			// Whatever zone the event is in, the reader sees when it is for them.
			const shown = (wall: string, at: Temporal.Instant) =>
				event.allDay
					? wall
					: at.toZonedDateTimeISO(zone).toPlainDateTime().toString();
			out.push({
				id: `${event.id}|${occurrence.startWall}`,
				calendarId: event.calendarId,
				href: event.href,
				title: event.summary,
				start: shown(occurrence.startWall, range.start),
				...(occurrence.endWall === undefined
					? {}
					: { end: shown(occurrence.endWall, range.end) }),
				allDay: event.allDay,
				startsAt: range.start.toString(),
				endsAt: range.end.toString(),
				calendar: {
					id: event.calendarId,
					name,
					scope: scope as "user" | "shared",
				},
				flagged: flagged.has(`${event.calendarId}|${event.href}`),
			});
		}
	}
	out.sort((a, b) =>
		a.startsAt === b.startsAt
			? a.id.localeCompare(b.id)
			: a.startsAt < b.startsAt
				? -1
				: 1,
	);
	return out;
}
