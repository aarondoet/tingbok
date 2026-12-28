/*
 * The events people create in a calendar of the app, and the invitations people have. Such an event is a source event
 * of this plugin (`builtin:calendar/event:<id>`) that is bound to the calendar it was created in. It is written there
 * at once, so whoever creates it learns when the calendar refuses it; everything after that is the work of the jobs,
 * as for the events of other plugins.
 */
import type { PluginDb, TimezoneContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	notExists,
} from "drizzle-orm";
import { availableProvider } from "./accounts.ts";
import {
	type AttendeeRow,
	type InvitedPeople,
	inviteesOf,
	invitationsOf,
	namedAttendees,
} from "./attendees.ts";
import { endOf } from "./invitations.ts";
import { connect, type ProviderEnv } from "./providers.ts";
import { rowsOf } from "./pull.ts";
import { copyOf } from "./push.ts";
import {
	type account,
	attendee,
	calendar,
	calendarEvent,
	link,
	sourceEvent,
	task,
} from "./schema.ts";
import {
	hashOf,
	newId,
	OWN_KIND,
	OWN_KIND_KEY,
	payloadOf,
	type SourceEnv,
	type StoredPayload,
	uidOf,
	writeSource,
} from "./source.ts";
import type {
	AttendeeReply,
	CalendarAttendee,
	CalendarBeforeWrite,
} from "./types.ts";
import { instantOf, wallClockOf } from "./values.ts";

type SourceRecord = typeof sourceEvent.$inferSelect;

export interface OwnEnv extends SourceEnv, ProviderEnv {
	zoneOf(context: TimezoneContext | null): Promise<string>;
}

/** Stores a new event and writes it to its calendar. When the calendar refuses it, nothing is stored. */
export async function createOwn(
	db: PluginDb,
	env: OwnEnv,
	{
		event,
		target,
		owner,
		createdBy,
		context,
	}: {
		event: CalendarBeforeWrite;
		target: typeof calendar.$inferSelect;
		owner: typeof account.$inferSelect;
		createdBy: string | undefined;
		context: TimezoneContext;
	},
): Promise<{ sourceKey: string; href: string }> {
	availableProvider(env, owner.provider);
	const sourceKey = `${OWN_KIND_KEY}:${newId()}`;
	const uid = uidOf(sourceKey, env.baseUrl);
	const people = env.attendees.people;
	const invitees = await inviteesOf(people, event.attendees ?? []);
	return db.transaction(async (tx) => {
		await writeSource(tx, env, {
			sourceKey,
			pluginId: "builtin:calendar",
			kind: OWN_KIND,
			payload: payloadOf(event),
			audience: {},
			context,
			invitees,
			calendarId: target.id,
			...(createdBy === undefined ? {} : { createdBy }),
		});
		const [source] = await tx
			.select()
			.from(sourceEvent)
			.where(eq(sourceEvent.sourceKey, sourceKey));
		const zone = await env.zoneOf(context);
		const { ics, ...copy } = await copyOf(
			tx,
			{ people },
			{ source: source!, ownerId: target.ownerId, uid, zone },
		);
		const written = await connect(tx, env, owner).call((provider, opened) =>
			provider.write(opened, {
				calendarId: target.href,
				uid,
				...copy,
				timeZone: zone,
				ics,
			}),
		);
		const stamp = env.now().toString();
		await tx.insert(link).values({
			id: newId(),
			sourceKey,
			calendarId: target.id,
			uid,
			href: written.id,
			etag: written.version ?? null,
			lastPushedHash: hashOf(ics),
			state: "synced",
			createdAt: stamp,
			updatedAt: stamp,
		});
		// The copy the lists read, so the event shows before the next pull.
		await tx
			.delete(calendarEvent)
			.where(
				and(
					eq(calendarEvent.calendarId, target.id),
					eq(calendarEvent.href, written.id),
				),
			);
		const mirror = rowsOf(
			target.id,
			{ href: written.id, etag: written.version ?? null, data: ics },
			stamp,
		);
		for (const row of mirror) await tx.insert(calendarEvent).values(row);
		return { sourceKey, href: written.id };
	});
}

/**
 * Deletes what is left of the removed events (or of one) whose calendar is gone with the account of its owner, once
 * nobody has to be told and no calendar has to be changed any more.
 */
export async function dropEnded(
	db: PluginDb,
	sourceKey?: string,
): Promise<void> {
	const ended = await db
		.select({ sourceKey: sourceEvent.sourceKey })
		.from(sourceEvent)
		.where(
			and(
				sourceKey === undefined
					? undefined
					: eq(sourceEvent.sourceKey, sourceKey),
				eq(sourceEvent.pluginId, "builtin:calendar"),
				eq(sourceEvent.kind, OWN_KIND),
				eq(sourceEvent.removed, true),
				isNull(sourceEvent.calendarId),
				notExists(
					db
						.select({ id: attendee.id })
						.from(attendee)
						.where(
							and(
								eq(attendee.sourceKey, sourceEvent.sourceKey),
								isNotNull(attendee.told),
							),
						),
				),
				notExists(
					db
						.select({ id: task.id })
						.from(task)
						.where(eq(task.sourceKey, sourceEvent.sourceKey)),
				),
				// A copy that is marked as cancelled stays in its calendar for good.
				notExists(
					db
						.select({ id: link.id })
						.from(link)
						.where(
							and(
								eq(link.sourceKey, sourceEvent.sourceKey),
								ne(link.state, "cancelled"),
							),
						),
				),
			),
		);
	if (ended.length === 0) return;
	const keys = ended.map((row) => row.sourceKey);
	await db.transaction(async (tx) => {
		await tx.delete(link).where(inArray(link.sourceKey, keys));
		await tx.delete(sourceEvent).where(inArray(sourceEvent.sourceKey, keys));
	});
}

/** An event as its attendees and its creator see it, at the times of the reader. */
export interface EventView {
	sourceKey: string;
	title: string;
	/** Wall-clock text in the reader's zone; a date for an all-day event. */
	start: string;
	end?: string;
	allDay: boolean;
	location?: string;
	attendees: CalendarAttendee[];
}

export interface InvitationView extends EventView {
	/** The id of the invitation. */
	id: string;
	reply?: AttendeeReply;
}

export interface OwnEventView extends EventView {
	/** The calendar it was created in; absent once that is gone. */
	calendarName?: string;
}

/** What the lists need. */
export interface ViewEnv {
	now(): Temporal.Instant;
	people: InvitedPeople;
	/** The zone of an event. */
	zoneOf(context: TimezoneContext | null): Promise<string>;
	/** The zone of the reader. */
	readerZone: string;
}

/** The most events of a list. */
const LIST_LIMIT = 200;

/** Whether an event can still be answered: it is neither removed nor cancelled, and it is not over. */
export async function isAhead(
	env: Pick<ViewEnv, "now" | "zoneOf">,
	source: Pick<SourceRecord, "removed" | "payload" | "context">,
): Promise<boolean> {
	const payload = source.payload as StoredPayload;
	if (source.removed || payload.status === "cancelled") return false;
	const end = endOf(payload, await env.zoneOf(source.context));
	return Temporal.Instant.compare(end, env.now()) > 0;
}

async function viewOf(
	db: PluginDb,
	env: ViewEnv,
	source: SourceRecord,
): Promise<EventView> {
	const payload = source.payload as StoredPayload;
	const zone = await env.zoneOf(source.context);
	const shown = (text: string) => {
		const value = wallClockOf(text);
		return value instanceof Temporal.PlainDate
			? text
			: instantOf(value, zone)
					.toZonedDateTimeISO(env.readerZone)
					.toPlainDateTime()
					.toString();
	};
	return {
		sourceKey: source.sourceKey,
		title: payload.title,
		start: shown(payload.start),
		...(payload.end === undefined ? {} : { end: shown(payload.end) }),
		allDay: payload.allDay,
		...(payload.location === undefined ? {} : { location: payload.location }),
		attendees: await namedAttendees(db, env.people, source.sourceKey),
	};
}

const byStart = (a: EventView, b: EventView) => a.start.localeCompare(b.start);

/** The invitations of a user to events that are not over, the soonest first. */
export async function listInvitations(
	db: PluginDb,
	env: ViewEnv,
	userId: string,
): Promise<InvitationView[]> {
	const personId = await env.people.personOf(userId);
	if (personId === undefined) return [];
	const views: InvitationView[] = [];
	for (const { row, source } of await invitationsOf(db, personId)) {
		if (!(await isAhead(env, source))) continue;
		views.push({
			...(await viewOf(db, env, source)),
			id: row.id,
			...(row.reply === null ? {} : { reply: row.reply }),
		});
	}
	return views.sort(byStart).slice(0, LIST_LIMIT);
}

/** The events a user created that are not over, the soonest first. */
export async function listOwn(
	db: PluginDb,
	env: ViewEnv,
	userId: string,
): Promise<OwnEventView[]> {
	const rows = await db
		.select({ source: sourceEvent, calendar: calendar.displayName })
		.from(sourceEvent)
		.leftJoin(calendar, eq(calendar.id, sourceEvent.calendarId))
		.where(
			and(eq(sourceEvent.createdBy, userId), eq(sourceEvent.removed, false)),
		)
		.orderBy(desc(sourceEvent.updatedAt));
	const views: OwnEventView[] = [];
	for (const { source, calendar: name } of rows) {
		if (!(await isAhead(env, source))) continue;
		views.push({
			...(await viewOf(db, env, source)),
			...(name === null ? {} : { calendarName: name }),
		});
	}
	return views.sort(byStart).slice(0, LIST_LIMIT);
}

/** The invitation of a user, when it is theirs and can still be answered. */
export async function invitationFor(
	db: PluginDb,
	env: Pick<ViewEnv, "now" | "zoneOf" | "people">,
	userId: string,
	id: string,
): Promise<AttendeeRow | undefined> {
	const personId = await env.people.personOf(userId);
	if (personId === undefined) return undefined;
	const found = (await invitationsOf(db, personId)).find(
		({ row }) => row.id === id,
	);
	return found !== undefined && (await isAhead(env, found.source))
		? found.row
		: undefined;
}
