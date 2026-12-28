/*
 * The events people create in a calendar of the app, and the invitations people have. Such an event is a source event
 * of this plugin (`builtin:calendar/event:<id>`) that is bound to the calendar it was created in. It is written there
 * at once, so whoever creates it learns when the calendar refuses it; everything after that is the work of the jobs,
 * as for the events of other plugins.
 */
import {
	ActionAbort,
	type PluginDb,
	type PluginId,
	type TimezoneContext,
} from "@tingbok/plugin-sdk";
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
	attendeesOf,
	namedAttendees,
	same,
} from "./attendees.ts";
import {
	cancelledEvent,
	changedEvent,
	type Selection,
	selected,
} from "./change.ts";
import { m } from "./i18n.gen.js";
import { saysOf } from "./invitations.ts";
import { detailsOf, payloadOf, type StoredPayload } from "./payload.ts";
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
import { repeatText } from "./repeats.ts";
import { upcomingDates } from "./series.ts";
import {
	hashOf,
	lockSource,
	movedFrom,
	newId,
	OWN_KIND,
	OWN_KIND_KEY,
	removeSource,
	type SourceEnv,
	uidOf,
	writeSource,
} from "./source.ts";
import type {
	AttendeeReply,
	CalendarAttendee,
	CalendarBeforeWrite,
	CalendarEventPatch,
	CalendarInvitee,
} from "./types.ts";
import { instantOf, wallClockOf } from "./values.ts";

/** A stored event. */
export type SourceRecord = typeof sourceEvent.$inferSelect;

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

/** An event that somebody created in the app, for its creator, or without a user for the system. */
export async function ownEvent(
	db: PluginDb,
	sourceKey: string,
	userId: string | undefined,
): Promise<SourceRecord | undefined> {
	const [found] = await db
		.select()
		.from(sourceEvent)
		.where(
			and(
				eq(sourceEvent.sourceKey, sourceKey),
				eq(sourceEvent.pluginId, "builtin:calendar"),
				eq(sourceEvent.kind, OWN_KIND),
				eq(sourceEvent.removed, false),
				userId === undefined ? undefined : eq(sourceEvent.createdBy, userId),
			),
		);
	return found;
}

/** An attendee as the list of an event names them. */
export const inviteeOf = (
	row: Pick<AttendeeRow, "personId" | "address" | "name">,
): CalendarInvitee =>
	row.personId === null
		? {
				address: row.address!,
				...(row.name === null ? {} : { name: row.name }),
			}
		: { personId: row.personId };

/** What another version of an event needs besides what it says. */
const partOf = (own: SourceRecord) => ({
	pluginId: own.pluginId,
	kind: own.kind,
	audience: {},
	context: own.context,
	...(own.calendarId === null ? {} : { calendarId: own.calendarId }),
	...(own.createdBy === null ? {} : { createdBy: own.createdBy }),
});

/** Shows a new version of an event to the other plugins, and answers it after their changes. */
async function shown(
	env: SourceEnv,
	own: SourceRecord,
	{
		payload,
		attendees,
		sender,
		sourceKey,
	}: {
		payload: StoredPayload;
		attendees: CalendarInvitee[];
		sender: PluginId;
		sourceKey?: string;
	},
) {
	const event = await env.beforeWrite({
		...detailsOf(payload),
		...(attendees.length === 0 ? {} : { attendees }),
		...(own.calendarId === null ? {} : { calendarId: own.calendarId }),
		...(own.createdBy === null ? {} : { createdBy: own.createdBy }),
		context: own.context ?? {},
		sender,
		...(sourceKey === undefined ? {} : { sourceKey }),
	});
	if ("refused" in event) throw new ActionAbort(event.refused);
	return {
		payload: payloadOf(event),
		invitees: await inviteesOf(env.attendees.people, event.attendees ?? []),
	};
}

/** Locks an event and makes sure that it still is the version a change was made from. */
async function lockVersion(tx: PluginDb, own: SourceRecord): Promise<void> {
	await lockSource(tx, own.sourceKey);
	const current = await ownEvent(tx, own.sourceKey, undefined);
	if (current?.revision !== own.revision) {
		throw new ActionAbort(m.error_event_changed);
	}
}

/**
 * Changes an event, or some dates of a series. Its calendars and its attendees follow through the jobs. A change from a
 * date on ends the series before it and starts a new one, whose attendees keep their answers unless it is at other
 * times; they get one mail, about the new series. Answers the key of the event that has the change.
 */
export async function changeOwn(
	db: PluginDb,
	env: SourceEnv,
	{
		own,
		selection,
		change,
		sender,
	}: {
		own: SourceRecord;
		selection: Selection;
		change: CalendarEventPatch;
		sender: PluginId;
	},
): Promise<{ sourceKey: string }> {
	const before = own.payload as StoredPayload;
	const rows = await attendeesOf(db, own.sourceKey);
	const invited = rows.map(inviteeOf);
	const { kept, event } = changedEvent(before, selection, change);
	const next = await shown(env, own, {
		payload: event,
		attendees: change.attendees ?? invited,
		sender,
		...(kept === undefined ? { sourceKey: own.sourceKey } : {}),
	});
	const rest =
		kept === undefined
			? undefined
			: await shown(env, own, {
					payload: kept,
					attendees: invited,
					sender,
					sourceKey: own.sourceKey,
				});
	return db.transaction(async (tx) => {
		await lockVersion(tx, own);
		if (rest === undefined) {
			await writeSource(tx, env, {
				...partOf(own),
				...next,
				sourceKey: own.sourceKey,
			});
			return { sourceKey: own.sourceKey };
		}
		const sourceKey = `${OWN_KIND_KEY}:${newId()}`;
		await writeSource(tx, env, {
			...partOf(own),
			...rest,
			sourceKey: own.sourceKey,
		});
		await writeSource(tx, env, {
			...partOf(own),
			...next,
			sourceKey,
			follows: own.sourceKey,
		});
		const moved = movedFrom(selected(before, selection), next.payload);
		for (const row of await attendeesOf(tx, sourceKey)) {
			const was = rows.find((item) => same(item, row));
			if (was === undefined) continue;
			await tx
				.update(attendee)
				.set({
					told: was.told,
					...(moved ? {} : { reply: was.reply, repliedAt: was.repliedAt }),
				})
				.where(eq(attendee.id, row.id));
			// The mail about the new series tells them that the old one ends. Who is not invited to it gets one about that.
			if (was.told === saysOf(before)) {
				await tx
					.update(attendee)
					.set({ told: saysOf(rest.payload) })
					.where(eq(attendee.id, was.id));
			}
		}
		return { sourceKey };
	});
}

/** Cancels an event, or some dates of a series. */
export async function cancelOwn(
	db: PluginDb,
	env: SourceEnv,
	{
		own,
		selection,
		sender,
	}: { own: SourceRecord; selection: Selection; sender: PluginId },
): Promise<void> {
	const rest = cancelledEvent(own.payload as StoredPayload, selection);
	if (rest === undefined) {
		await removeSource(db, env, own.sourceKey);
		return;
	}
	const next = await shown(env, own, {
		payload: rest,
		attendees: (await attendeesOf(db, own.sourceKey)).map(inviteeOf),
		sender,
		sourceKey: own.sourceKey,
	});
	await db.transaction(async (tx) => {
		await lockVersion(tx, own);
		await writeSource(tx, env, {
			...partOf(own),
			...next,
			sourceKey: own.sourceKey,
		});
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

/** An event as its attendees and its creator see it, at the times of the reader; a series with its next date. */
export interface EventView {
	sourceKey: string;
	title: string;
	/** Wall-clock text in the reader's zone; a date for an all-day event. */
	start: string;
	end?: string;
	allDay: boolean;
	/** How a series repeats. */
	repeats?: string;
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

/** Whether an event can still be answered: it is neither removed nor cancelled, and a date of it is not over. */
export async function isAhead(
	env: Pick<ViewEnv, "now" | "zoneOf">,
	source: Pick<SourceRecord, "removed" | "payload" | "context">,
): Promise<boolean> {
	const payload = source.payload as StoredPayload;
	if (source.removed || payload.status === "cancelled") return false;
	const zone = await env.zoneOf(source.context);
	return upcomingDates(payload, zone, env.now(), 1).length > 0;
}

async function viewOf(
	db: PluginDb,
	env: ViewEnv,
	source: SourceRecord,
): Promise<EventView> {
	const payload = source.payload as StoredPayload;
	const zone = await env.zoneOf(source.context);
	// Only events with a date to come are listed.
	const { event } = upcomingDates(payload, zone, env.now(), 1)[0]!;
	const readable = (text: string) => {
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
		title: event.title,
		start: readable(event.start),
		...(event.end === undefined ? {} : { end: readable(event.end) }),
		allDay: event.allDay,
		...(payload.recurrence === undefined
			? {}
			: {
					repeats: repeatText(
						payload.recurrence.rule,
						Temporal.PlainDate.from(payload.start.slice(0, 10)),
					),
				}),
		...(event.location === undefined ? {} : { location: event.location }),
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
