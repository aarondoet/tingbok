/*
 * The meetings service: plans the protocols of the meeting blocks, removes what a removed block planned, pushes
 * the calendar events of protocols and runs the recurrences. The host's services come in through `MeetingPorts`,
 * so the rules are tested against fakes and the database. Multi-step writes that span the core protocol table
 * (creating or editing a planned protocol) are idempotent, so a retry completes them without a duplicate.
 */
import type {
	PluginDb,
	PluginExports,
	ServerContext,
	SyntaxRoot,
	TypeReaders,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, gte, inArray, not } from "drizzle-orm";
import { parse as parseYaml } from "yaml";
import { meeting } from "./schema.ts";
import {
	dateText,
	type Meeting,
	meetingOriginKey,
	plannedDateIn,
	type PlannedDate,
	plannedDateOf,
	protocolSourceKey,
	recurrenceOriginKey,
	recurrenceStarts,
	type StoredRecurrence,
} from "./model.ts";

/** The protocol services this plugin uses. */
export type MeetingProtocols = Pick<
	ServerContext["protocols"],
	| "find"
	| "get"
	| "readText"
	| "getType"
	| "editFrontMatter"
	| "create"
	| "deletePlanned"
>;

/** The calendar exports this plugin uses, when `builtin:calendar` runs. */
export type MeetingCalendar = Pick<
	NonNullable<PluginExports["builtin:calendar"]>,
	"upsertEvent" | "removeEvent" | "registerSourceKind" | "attendeesOf"
>;

/** The per-type settings of the plugin (see `manifest.ts`). */
export interface MeetingTypeSettings {
	pushToCalendars: boolean;
	calendarAudience: "readers" | "groups";
	calendarGroups: string[];
	/** Whether the expected members of the type are invited to its planned meetings. */
	inviteExpected: boolean;
	/** The online meeting URL of the type's meetings that name none; empty for none. */
	defaultUrl: string;
	createAtCompile: boolean;
}

/** Everything the service reads from the host. */
export interface MeetingPorts {
	db: PluginDb;
	protocols: MeetingProtocols;
	types: {
		readers(typeId: string): Promise<TypeReaders | undefined>;
		readable(): Promise<{ id: string; recurrence?: StoredRecurrence }[]>;
	};
	calendar?: MeetingCalendar;
	/** The people who are expected at the meetings of a type; none while attendance does not run or knows no group. */
	expectedPeople(typeId: string): Promise<{ personId: string }[]>;
	typeSettings(typeId: string): Promise<MeetingTypeSettings>;
	/** The URL another plugin supplies for a protocol's meeting (the `meeting.url` hook), if any. */
	suppliedUrl(input: {
		protocolId: string;
		typeId: string;
	}): Promise<string | undefined>;
	recurrenceDaysAhead(): Promise<number>;
	timeZone(): Promise<string>;
	now(): Temporal.Instant;
}

/** Today in the instance zone. */
export async function todayOf(
	ports: MeetingPorts,
): Promise<Temporal.PlainDate> {
	return ports
		.now()
		.toZonedDateTimeISO(await ports.timeZone())
		.toPlainDate();
}

/** A `planned` protocol, as the status says; anything else has started. */
const PLANNED = "planned";

/**
 * Plans the protocols of the meetings a compile or a publish found in a protocol. A meeting without a planned
 * protocol gets one (keyed by its identity, so a repeat creates nothing); a planned one that is still planned
 * follows the block's date and location. A planned protocol that has started is not touched.
 */
export async function planMeetings(
	ports: MeetingPorts,
	input: { protocolId: string; typeId: string; meetings: readonly Meeting[] },
): Promise<void> {
	for (const found of input.meetings) {
		const date = plannedDateOf(found.data);
		const [row] = await ports.db
			.select()
			.from(meeting)
			.where(eq(meeting.id, found.id));
		let plannedId = row?.plannedProtocolId ?? undefined;
		if (plannedId !== undefined) {
			const planned = await ports.protocols.get(plannedId);
			if (planned?.status === PLANNED) {
				await ports.protocols.editFrontMatter({
					protocolId: plannedId,
					key: "date",
					change: () => dateText(date),
				});
				await ports.protocols.editFrontMatter({
					protocolId: plannedId,
					key: "location",
					change: () => found.data.location,
				});
			}
		} else {
			const created = await ports.protocols.create({
				typeId: input.typeId,
				originKey: meetingOriginKey(found.id),
				date,
				frontMatter:
					found.data.location === undefined
						? {}
						: { location: found.data.location },
				agenda: found.data.agenda,
			});
			plannedId = created.protocolId;
		}
		await ports.db
			.insert(meeting)
			.values({
				id: found.id,
				sourceProtocolId: input.protocolId,
				typeId: input.typeId,
				plannedProtocolId: plannedId,
				date: found.data.date,
				title: found.data.title ?? null,
				location: found.data.location ?? null,
				url: found.data.url ?? null,
			})
			.onConflictDoUpdate({
				target: meeting.id,
				set: {
					plannedProtocolId: plannedId,
					date: found.data.date,
					title: found.data.title ?? null,
					location: found.data.location ?? null,
					url: found.data.url ?? null,
				},
			});
		// A changed URL is no front-matter change, so no hook rewrites the event: write it here.
		if (
			plannedId !== undefined &&
			(row === undefined || row.url !== (found.data.url ?? null))
		) {
			await pushProtocolEvent(ports, plannedId);
		}
	}
}

/**
 * Drops the meetings a protocol no longer holds: a planned protocol that is still `planned` is deleted; one that
 * has started stays, and only the link to the block is removed.
 */
export async function removeMissingMeetings(
	ports: MeetingPorts,
	input: { protocolId: string; presentIds: readonly string[] },
): Promise<void> {
	const rows = await ports.db
		.select()
		.from(meeting)
		.where(
			input.presentIds.length === 0
				? eq(meeting.sourceProtocolId, input.protocolId)
				: and(
						eq(meeting.sourceProtocolId, input.protocolId),
						not(inArray(meeting.id, [...input.presentIds])),
					),
		);
	for (const row of rows) {
		if (row.plannedProtocolId !== null) {
			const planned = await ports.protocols.get(row.plannedProtocolId);
			if (planned?.status === PLANNED) {
				await ports.protocols.deletePlanned(row.plannedProtocolId);
			}
		}
		await ports.db.delete(meeting).where(eq(meeting.id, row.id));
	}
}

/**
 * After a compile: the meetings the text holds are planned when the type creates them at compile, and the links of
 * meetings the text no longer holds are removed (their planned protocols with them, while still planned).
 */
export async function reconcileCompiled(
	ports: MeetingPorts,
	input: {
		protocolId: string;
		typeId: string;
		tree: SyntaxRoot;
		meetings: readonly Meeting[];
	},
): Promise<void> {
	const settings = await ports.typeSettings(input.typeId);
	if (settings.createAtCompile) {
		await planMeetings(ports, {
			protocolId: input.protocolId,
			typeId: input.typeId,
			meetings: input.meetings,
		});
	}
	await removeMissingMeetings(ports, {
		protocolId: input.protocolId,
		presentIds: input.meetings.map((found) => found.id),
	});
}

/** After a publish: every meeting of the published text is planned (republishing finds the same protocols). */
export async function planPublished(
	ports: MeetingPorts,
	input: { protocolId: string; typeId: string; meetings: readonly Meeting[] },
): Promise<void> {
	await planMeetings(ports, input);
}

/** `{ url }` for a URL, nothing otherwise. */
function urlField(url: string | undefined): { url?: string } {
	return url === undefined ? {} : { url };
}

/**
 * The online meeting URL of a planned protocol: the one its meeting block names, else the one another plugin
 * supplies, else the default of its type.
 */
async function effectiveUrl(
	ports: MeetingPorts,
	planned: { protocolId: string; typeId: string; url: string | null },
): Promise<string | undefined> {
	const { protocolId, typeId, url } = planned;
	if (url !== null) return url;
	const supplied = await ports.suppliedUrl({ protocolId, typeId });
	if (supplied !== undefined) return supplied;
	const { defaultUrl } = await ports.typeSettings(typeId);
	return defaultUrl === "" ? undefined : defaultUrl;
}

/**
 * The online meeting URL of a protocol: the one of the meeting block that planned it, else the one another plugin
 * supplies, else the default of its type. Undefined when the protocol is gone or has none. The caller decides who
 * may see it.
 */
export async function meetingUrlOf(
	ports: MeetingPorts,
	protocolId: string,
): Promise<string | undefined> {
	const protocol = await ports.protocols.get(protocolId);
	if (protocol === undefined) return undefined;
	const [link] = await ports.db
		.select()
		.from(meeting)
		.where(eq(meeting.plannedProtocolId, protocolId));
	return effectiveUrl(ports, {
		protocolId,
		typeId: protocol.typeId,
		url: link?.url ?? null,
	});
}

/** The meetings of a protocol that have a planned protocol still to come, for the "Next meeting" card. */
export async function nextMeetingsOf(
	ports: MeetingPorts,
	protocolId: string,
): Promise<
	{
		meetingId: string;
		date: string;
		title?: string;
		location?: string;
		url?: string;
		plannedProtocolId: string;
		slug: string;
	}[]
> {
	const rows = await ports.db
		.select()
		.from(meeting)
		.where(eq(meeting.sourceProtocolId, protocolId));
	const found = [];
	for (const row of rows) {
		if (row.plannedProtocolId === null) continue;
		const planned = await ports.protocols.get(row.plannedProtocolId);
		if (planned?.status !== PLANNED) continue;
		found.push({
			meetingId: row.id,
			date: row.date,
			...(row.title === null ? {} : { title: row.title }),
			...(row.location === null ? {} : { location: row.location }),
			...urlField(
				await effectiveUrl(ports, {
					protocolId: row.plannedProtocolId,
					typeId: row.typeId,
					url: row.url,
				}),
			),
			plannedProtocolId: row.plannedProtocolId,
			slug: planned.slug,
		});
	}
	return found.sort((a, b) => a.date.localeCompare(b.date));
}

/** How many upcoming meetings the dashboard lists. */
export const UPCOMING_LIMIT = 10;

export type UpcomingMeeting = {
	meetingId: string;
	date: string;
	title?: string;
	location?: string;
	url?: string;
	plannedProtocolId: string;
	slug: string;
};

/**
 * The planned meetings of the given types that have not begun, counted from today in the instance zone, soonest
 * first and at most `UPCOMING_LIMIT`. A meeting whose planned protocol has left `planned` is left out.
 */
export async function upcomingMeetingsOf(
	ports: MeetingPorts,
	typeIds: readonly string[],
): Promise<UpcomingMeeting[]> {
	if (typeIds.length === 0) return [];
	const today = (await todayOf(ports)).toString();
	const rows = await ports.db
		.select()
		.from(meeting)
		.where(
			and(inArray(meeting.typeId, [...typeIds]), gte(meeting.date, today)),
		);
	const found: UpcomingMeeting[] = [];
	for (const row of rows) {
		if (row.plannedProtocolId === null) continue;
		const planned = await ports.protocols.get(row.plannedProtocolId);
		if (planned?.status !== PLANNED) continue;
		found.push({
			meetingId: row.id,
			date: row.date,
			...(row.title === null ? {} : { title: row.title }),
			...(row.location === null ? {} : { location: row.location }),
			...urlField(
				await effectiveUrl(ports, {
					protocolId: row.plannedProtocolId,
					typeId: row.typeId,
					url: row.url,
				}),
			),
			plannedProtocolId: row.plannedProtocolId,
			slug: planned.slug,
		});
	}
	return found
		.sort((a, b) => a.date.localeCompare(b.date))
		.slice(0, UPCOMING_LIMIT);
}

/** The calendar event of a protocol (its source key is per protocol): written, or removed when pushes are off. */
export async function pushProtocolEvent(
	ports: MeetingPorts,
	protocolId: string,
): Promise<void> {
	const calendar = ports.calendar;
	if (calendar === undefined) return;
	const protocol = await ports.protocols.get(protocolId);
	if (protocol === undefined) {
		await calendar.removeEvent(protocolSourceKey(protocolId));
		return;
	}
	const settings = await ports.typeSettings(protocol.typeId);
	const sourceKey = protocolSourceKey(protocolId);
	const invited = await inviteesFor(ports, calendar, protocol, settings);
	// With the setting switched off the meeting still takes place, so nobody is told that it is cancelled.
	const withdraw = () =>
		calendar.removeEvent(sourceKey, { notify: settings.inviteExpected });
	if (!settings.pushToCalendars && invited.length === 0) {
		await withdraw();
		return;
	}
	if (
		!settings.inviteExpected &&
		(await calendar.attendeesOf(sourceKey)).length > 0
	) {
		await withdraw();
	}
	const type = await ports.protocols.getType(protocol.typeId);
	const [link] = await ports.db
		.select()
		.from(meeting)
		.where(eq(meeting.plannedProtocolId, protocolId));
	const place: Place = (await placeOf(ports, protocol)) ?? {
		date: protocol.date,
	};
	// Without the push only the invited people hear of the meeting.
	const audience = settings.pushToCalendars
		? await audienceOf(ports, protocol.typeId, settings)
		: {};
	// The URL is internal: an event for everyone (anonymous readers) leaves it out.
	const url = audience.everyone
		? undefined
		: await effectiveUrl(ports, {
				protocolId,
				typeId: protocol.typeId,
				url: link?.url ?? null,
			});
	await calendar.upsertEvent(
		{
			sourceKey,
			title: link?.title ?? type?.name ?? protocol.slug,
			start: place.date,
			...(place.location === undefined ? {} : { location: place.location }),
			...urlField(url),
			status: protocol.status === PLANNED ? "tentative" : "confirmed",
			audience,
			...(invited.length === 0 ? {} : { attendees: invited }),
		},
		{ protocolId },
	);
}

/**
 * Whom the event of a protocol invites: the expected members of its type while the meeting is planned. Once it has
 * begun the list stays as it was, so nobody is invited or taken off during the meeting, and a protocol that was never
 * planned invites nobody.
 */
async function inviteesFor(
	ports: MeetingPorts,
	calendar: MeetingCalendar,
	protocol: { id: string; typeId: string; status: string },
	settings: MeetingTypeSettings,
): Promise<{ personId: string }[]> {
	if (!settings.inviteExpected) return [];
	if (protocol.status === PLANNED) {
		return (await ports.expectedPeople(protocol.typeId)).map(
			({ personId }) => ({ personId }),
		);
	}
	const attendees = await calendar.attendeesOf(protocolSourceKey(protocol.id));
	return attendees.flatMap(({ personId }) =>
		personId === undefined ? [] : [{ personId }],
	);
}

/** The per-type settings that the calendar events of a type's protocols follow. */
export const EVENT_SETTINGS: readonly string[] = [
	"pushToCalendars",
	"calendarAudience",
	"calendarGroups",
	"inviteExpected",
	"defaultUrl",
] satisfies (keyof MeetingTypeSettings)[];

/** How many protocols one run of the job that rewrites a type's events handles. */
export const EVENTS_PAGE = 50;

/**
 * Rewrites (or removes) the calendar events of a type's protocols from today on, one page of them, by its name,
 * its settings and its readers as they are now. An event that would not change is left alone. Returns the cursor of the next page, if any.
 */
export async function refreshUpcomingEvents(
	ports: MeetingPorts,
	input: { typeId: string; after?: string },
): Promise<string | undefined> {
	if (ports.calendar === undefined) return undefined;
	const page = await ports.protocols.find({
		...input,
		dateFrom: await todayOf(ports),
		limit: EVENTS_PAGE,
	});
	for (const { id } of page.protocols) await pushProtocolEvent(ports, id);
	return page.next;
}

/** The audience of a type's meetings: its readers, or the groups its settings name. */
export async function audienceOf(
	ports: MeetingPorts,
	typeId: string,
	settings: MeetingTypeSettings,
): Promise<{
	users?: string[];
	groups?: string[];
	everyone?: boolean;
	sharedCalendar?: boolean;
}> {
	if (settings.calendarAudience === "groups") {
		return { groups: settings.calendarGroups, sharedCalendar: true };
	}
	const readers = await ports.types.readers(typeId);
	if (readers === undefined) return { sharedCalendar: true };
	return readers.everyone
		? { everyone: true, sharedCalendar: true }
		: { groups: readers.groups, sharedCalendar: true };
}

/** When and where a meeting takes place. */
export interface Place {
	date: PlannedDate;
	location?: string;
}

/**
 * When and where a protocol's meeting takes place, from its front matter (`location` is the key the plugin claims).
 * The host stores the start of a protocol once it has begun; the date of a planned one is that of its slug, so its
 * text says when it starts. Undefined while the front matter cannot be read, as when somebody is typing in it.
 */
export async function placeOf(
	ports: Pick<MeetingPorts, "protocols">,
	protocol: { id: string; status: string; date: PlannedDate },
): Promise<Place | undefined> {
	const text = await ports.protocols.readText(protocol.id, {
		version: "public",
	});
	const match = /^---\n([\s\S]*?)\n---/.exec(text ?? "");
	let data: { date?: unknown; location?: unknown };
	try {
		data = (parseYaml(match?.[1] ?? "") as typeof data | null) ?? {};
	} catch {
		return undefined;
	}
	const date =
		protocol.status === PLANNED && data.date !== undefined
			? plannedDateIn(data.date)
			: protocol.date;
	if (date === undefined) return undefined;
	const { location } = data;
	return {
		date,
		...(typeof location === "string" && location !== "" ? { location } : {}),
	};
}

/** Removes a protocol's calendar event (its protocol is gone). */
export async function removeProtocolEvent(
	ports: MeetingPorts,
	protocolId: string,
): Promise<void> {
	await ports.calendar?.removeEvent(protocolSourceKey(protocolId));
	await ports.db
		.update(meeting)
		.set({ plannedProtocolId: null })
		.where(eq(meeting.plannedProtocolId, protocolId));
}

/**
 * The recurrence pass: every type with a recurrence gets a planned protocol for each occurrence from today to the
 * horizon. Each occurrence is keyed by its type and date, so a repeat (the next day's run, another instance) creates
 * nothing. Returns the number of protocols created.
 */
export async function ensureRecurrences(ports: MeetingPorts): Promise<number> {
	const today = await todayOf(ports);
	const horizon = today.add({ days: await ports.recurrenceDaysAhead() });
	let created = 0;
	for (const type of await ports.types.readable()) {
		if (type.recurrence === undefined) continue;
		for (const start of recurrenceStarts(type.recurrence, today, horizon)) {
			const result = await ports.protocols.create({
				typeId: type.id,
				originKey: recurrenceOriginKey(type.id, dateText(start)),
				date: start,
				frontMatter: {},
				agenda: [],
			});
			if (result.created) created += 1;
		}
	}
	return created;
}
