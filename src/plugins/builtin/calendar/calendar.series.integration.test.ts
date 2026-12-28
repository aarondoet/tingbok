/*
 * Events that repeat, and changing and cancelling what somebody created: one date, a date with all following ones, or
 * the whole event. The people directory is the real plugin, the calendars are on a fake CalDAV server, and the mail
 * plugin is a stand-in that keeps what it was asked to send.
 */
import {
	AccessDenied,
	definePlugin,
	HookAbort,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type FakeCaldav,
	startFakeCaldav,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	messageReference,
	sampleMessages,
} from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import type { PeopleExports } from "../people/types.ts";
import { without } from "./payload.ts";
import { CALDAV } from "./providers.ts";
import { calendar, sourceEvent } from "./schema.ts";
import type {
	CalendarAttendee,
	CalendarBeforeWrite,
	InvitationPageData,
} from "./types.ts";

const CAL = "builtin:calendar" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MAIL = "builtin:mail" as PluginId;
const CLUB = "example:club" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const NOBODY = { kind: "anonymous" } as const;
type Actor = { kind: "user" | "anonymous"; id?: string };

interface SentMail {
	to: string;
	subject: string;
	text: string;
	attachments: { content: Uint8Array }[];
}
const sent: SentMail[] = [];
const { m: texts } = sampleMessages("plugin_example_club_", ["text"]);
const names = { title: texts.text as never, description: texts.text as never };

const database = await useTestDatabase();
let host: TestHost;
let ana: FakeCaldav;
let ben: FakeCaldav;
let club: ServerContext;
/** Where the calendar plugin asks for time zones. */
let zones: ServerContext["time"];
let calendarId = "";
const persons = { ben: "", cleo: "" };
/** What a handler of `event.before-write` does with the next events. */
let beforeWrite: ((event: CalendarBeforeWrite) => object) | undefined;

/** A Monday in two to three weeks, so a series is still to come whenever the test runs. */
const TODAY = Temporal.Now.plainDateISO("UTC");
const FIRST = TODAY.add({ days: 22 - TODAY.dayOfWeek }).toPlainDateTime({
	hour: 18,
});
const week = (number: number, hour = 18) =>
	FIRST.add({ weeks: number }).with({ hour }).toString();
const compact = (text: string) => text.replaceAll(/[-:]/g, "");
const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";

beforeAll(async () => {
	// The texts of every plugin, in English as in a request of Ana.
	setContextProvider(() => ({
		locale: "en",
		sources: Array.from({ length: 200 }, (_, id) => id),
		epoch: 0,
	}));
	const server = (name: string) =>
		startFakeCaldav({
			username: name,
			password: "pw",
			calendars: [{ name: `${name}-cal`, displayName: `${name}-cal` }],
		});
	ana = await server("ana");
	ben = await server("ben");
	const { default: calendarServer } = await import("./server.ts");
	host = await createTestHost({
		database: databaseFromEnv(database.env),
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "de" },
		],
		plugins: [
			{
				manifest: (await import("../people/manifest.ts")).default,
				server: (await import("../people/server.ts")).default as never,
				migrations: fileURLToPath(
					new URL("../people/drizzle", import.meta.url),
				),
			},
			{
				manifest: (await import("./manifest.ts")).default,
				server: {
					...calendarServer,
					setup: (ctx: ServerContext) => {
						zones = ctx.time;
						return calendarServer.setup!(ctx as never);
					},
				} as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: MAIL,
					version: "0.7.0",
					apiVersion: "^0.0.0",
					...names,
				}),
				server: {
					actions: {},
					setup: () => ({
						isConfigured: async () => true,
						sendMail: async (input: SentMail) => void sent.push(input),
					}),
				} as never,
			},
			{
				manifest: definePlugin({
					id: CLUB,
					version: "1.0.0",
					apiVersion: "^0.0.0",
					...names,
					dependencies: { required: { [CAL]: "*", [PEOPLE]: "*" } },
				}),
				server: {
					actions: {},
					setup: (ctx: ServerContext) => {
						club = ctx;
						ctx.hooks.before(
							"builtin:calendar/event.before-write",
							(event) => beforeWrite?.(event as CalendarBeforeWrite) as never,
						);
						ctx.plugins.extend("builtin:calendar", (found) =>
							found.registerSourceKind({
								id: "training",
								label: messageReference("training"),
								defaultEnabled: true,
							}),
						);
					},
				} as never,
			},
		],
	});
	expect([...host.failures]).toEqual([]);
	const people: PeopleExports = club.plugins.get("builtin:people")!;
	persons.ben = (
		await people.createPerson({ displayName: "Ben Example", kind: "contact" })
	).personId;
	await people.linkPerson(persons.ben, "u-ben");
	persons.cleo = (
		await people.createPerson({
			displayName: "Cleo Contact",
			kind: "contact",
			email: "cleo@example.net",
		})
	).personId;
	for (const [actor, caldav, username] of [
		[ANA, ana, "ana"],
		[BEN, ben, "ben"],
	] as const) {
		const account = await act<{ calendars: { id: string }[] }>(
			"saveAccount",
			{
				label: "Mine",
				provider: CALDAV,
				fields: { serverUrl: caldav.url, username, password: "pw" },
			},
			actor,
		);
		const { id } = account.calendars[0]!;
		if (username === "ana") calendarId = id;
		await act(
			"setCalendar",
			{ calendarId: id, push: true, isDefault: true },
			actor,
		);
	}
	await runQueued();
});
afterAll(async () => {
	setContextProvider(() => undefined);
	await host?.close();
	await ana?.close();
	await ben?.close();
});
beforeEach(async () => {
	beforeWrite = undefined;
	await runQueued();
	sent.length = 0;
});

const act = async <T = unknown>(
	name: string,
	input: object,
	actor: Actor = ANA,
) =>
	(await host
		.action(CAL, name)!
		.def.handler(input as never, { db: host.db(CAL), actor } as never)) as T;

const api = () => club.plugins.get("builtin:calendar")!;

let ran = 0;
/** Delivers the outbox and runs the queued jobs until nothing new is queued. */
async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		await host.deliverEvents();
		if (ran >= host.enqueued.length) return;
		const { name, payload } = host.enqueued[ran]!;
		ran += 1;
		const [plugin, job] = name.split("/") as [PluginId, string];
		await host.runJob(plugin, job, payload);
	}
}

/** The calendar texts on a server that name a title, without the folds of long lines. */
const copiesOn = (server: FakeCaldav, title: string) =>
	[...server.objects.values()]
		.map((item) => item.data.replaceAll("\r\n ", ""))
		.filter((data) => data.includes(`SUMMARY:${title}`));
const icsOf = ({ attachments }: SentMail) =>
	new TextDecoder().decode(attachments[0]!.content).replaceAll("\r\n ", "");

/** Creates an event of Ana in her calendar, a series unless `rule` is undefined. */
const create = async (title: string, details: object = {}) => {
	await act("createEvent", {
		calendarId,
		title,
		start: FIRST.toString(),
		end: FIRST.add({ hours: 2 }).toString(),
		allDay: false,
		rule: `${WEEKLY};COUNT=6`,
		people: [persons.ben],
		addresses: [{ address: "guest@example.com", name: "Gus" }],
		...details,
	});
	const [row] = (
		await host
			.db(CAL)
			.select()
			.from(sourceEvent)
			.where(eq(sourceEvent.removed, false))
	).filter(({ payload }) => (payload as { title: string }).title === title);
	return row!.sourceKey;
};
type Own = {
	revision: number;
	title: string;
	start: string;
	end?: string;
	allDay: boolean;
	rule?: string;
	timeZone?: string;
	attendees: { id: string; name: string }[];
	dates: { at: string; start: string }[];
};
const own = (sourceKey: string, selection: object = {}, actor: Actor = ANA) =>
	act<Own>("ownEvent", { sourceKey, scope: "all", ...selection }, actor);
/** Changes what the form shows for the chosen dates, as somebody does who edits some fields. */
const change = async (
	sourceKey: string,
	selection: { scope: "this" | "following" | "all"; at?: string },
	fields: object,
	actor: Actor = ANA,
) => {
	const { attendees, ...loaded } = await own(sourceKey, selection, actor);
	const shown = without(loaded, "timeZone", "dates");
	return (
		await act<{ sourceKey: string }>(
			"changeEvent",
			{
				sourceKey,
				...selection,
				...shown,
				attendees: attendees.map(({ id }) => id),
				...fields,
			},
			actor,
		)
	).sourceKey;
};
type Listed = {
	id: string;
	sourceKey: string;
	title: string;
	start: string;
	repeats?: string;
	attendees: CalendarAttendee[];
};
const lists = (actor: Actor) =>
	act<{ invited: Listed[]; created: Listed[] }>("invitations", {}, actor);
const accept = async (title: string) => {
	const { invited } = await lists(BEN);
	await act(
		"reply",
		{ id: invited.find((item) => item.title === title)!.id, reply: "accepted" },
		BEN,
	);
};
const replyOfBen = async (sourceKey: string) =>
	(await api().getEvent(sourceKey))!.attendees.find(
		({ personId }) => personId === persons.ben,
	)!.reply;

describe("a series", () => {
	it("is one event with a rule in the calendars, the lists and the mails", async () => {
		const sourceKey = await create("Practice");
		await runQueued();
		for (const server of [ana, ben]) {
			const [copy] = copiesOn(server, "Practice");
			expect(copy).toContain(`RRULE:${WEEKLY};COUNT=6`);
			expect(copy).toContain('CN="Gus"');
		}
		expect(sent.map(({ to, subject }) => [to, subject])).toEqual([
			["ben@example.org", expect.stringContaining("Practice")],
			["guest@example.com", expect.stringContaining("Practice")],
		]);
		expect(sent[0]!.text).toContain(
			"Wiederholung: Jede Woche am Montag, 6-mal",
		);
		expect(sent[1]!.text).toContain("Repeats: Every week on Monday, 6 times");
		expect(sent[1]!.text).toContain("Accept:");
		const listed = {
			title: "Practice",
			start: week(0),
			repeats: "Every week on Monday, 6 times",
		};
		expect((await lists(ANA)).created).toMatchObject([listed]);
		expect((await lists(BEN)).invited).toMatchObject([listed]);

		// What the reply page shows.
		const token = /token=([\w-]+)/.exec(sent[1]!.text)![1]!;
		expect(
			await act<InvitationPageData>("invitation", { token }, NOBODY),
		).toMatchObject({
			state: "open",
			repeats: "Every week on Monday, 6 times",
			differing: [],
		});
		expect(await api().listDates(sourceKey, { limit: 2 })).toMatchObject([
			{ at: FIRST, event: { title: "Practice", start: FIRST } },
			{ event: { start: FIRST.add({ weeks: 1 }) } },
		]);
	});

	it("is not created in one's own calendar where a shared one is meant", async () => {
		await expect(
			act("createSharedEvent", {
				calendarId,
				title: "Private",
				start: FIRST.toString(),
				allDay: false,
			}),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("is refused with a rule that gives no date", async () => {
		await expect(create("Never", { rule: "" })).rejects.toThrow("error_repeat");
	});

	it("comes from a plugin too, with its exceptions", async () => {
		await api().upsertEvent({
			sourceKey: `${CLUB}/training:1`,
			title: "Training",
			start: FIRST,
			audience: { users: ["u-ben"] },
			recurrence: {
				rule: WEEKLY,
				exceptions: [{ at: FIRST.add({ weeks: 1 }) }],
			},
		});
		await runQueued();
		expect(copiesOn(ben, "Training")[0]).toContain(
			`EXDATE:${compact(week(1))}Z`,
		);
	});
});

describe("changing one date", () => {
	it("tells everybody, keeps the answers, and leaves the other dates", async () => {
		const sourceKey = await create("Choir");
		await runQueued();
		await accept("Choir");
		await runQueued();
		sent.length = 0;
		const { dates } = await own(sourceKey);
		expect(dates).toHaveLength(6);
		expect(dates[1]).toEqual({ at: week(1), start: week(1) });

		await change(
			sourceKey,
			{ scope: "this", at: week(1) },
			{
				title: "Concert",
				start: week(1, 19),
				end: week(1, 21),
				location: "Hall",
			},
		);
		await runQueued();
		for (const server of [ana, ben]) {
			expect(copiesOn(server, "Concert")).toHaveLength(1);
			expect(copiesOn(server, "Concert")[0]).toContain(
				`RECURRENCE-ID:${compact(week(1))}Z`,
			);
		}
		expect(sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"guest@example.com",
		]);
		expect(sent[1]!.text).toContain("Dates that differ:");
		expect(sent[1]!.text).toMatch(/: Concert, .*Hall/);
		expect(await replyOfBen(sourceKey)).toBe("accepted");
		expect((await own(sourceKey)).dates[1]).toEqual({
			at: week(1),
			start: week(1, 19),
		});

		// The first date is cancelled: the lists go on with the next one.
		await act("cancelEvent", { sourceKey, scope: "this", at: week(0) });
		expect((await lists(ANA)).created).toContainEqual(
			expect.objectContaining({ title: "Concert", start: week(1, 19) }),
		);
		await runQueued();
		expect(copiesOn(ana, "Choir")[0]).toContain(`EXDATE:${compact(week(0))}Z`);
		expect(sent.at(-1)!.text).toContain("does not take place");
	});

	it("is refused for a date that is gone", async () => {
		const sourceKey = await create("Chess");
		const selection = { scope: "this", at: week(2) } as const;
		await act("cancelEvent", { sourceKey, ...selection });
		await expect(own(sourceKey, selection)).rejects.toThrow("error_event_date");
		await expect(own(sourceKey, { scope: "this" })).rejects.toThrow(
			"error_event_date",
		);
	});
});

describe("changing a date and all following ones", () => {
	it("makes two series, and one mail about the change", async () => {
		const sourceKey = await create("Yoga");
		await runQueued();
		await accept("Yoga");
		await runQueued();
		sent.length = 0;
		const next = await change(
			sourceKey,
			{ scope: "following", at: week(2) },
			{ location: "Studio" },
		);
		expect(next).not.toBe(sourceKey);
		await runQueued();
		expect(copiesOn(ana, "Yoga")).toHaveLength(2);
		const rules = copiesOn(ben, "Yoga")
			.map((copy) => /RRULE:(.*)\r/.exec(copy)![1])
			.sort();
		expect(rules).toEqual([
			`${WEEKLY};COUNT=4`,
			`${WEEKLY};UNTIL=${compact(FIRST.add({ weeks: 2 }).toPlainDate().subtract({ days: 1 }).toString())}T235959Z`,
		]);
		// The mail is about the new series, and its file ends the old one as well.
		expect(sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"guest@example.com",
		]);
		expect(sent[1]!.text).toContain("Studio");
		expect(icsOf(sent[1]!).match(/BEGIN:VEVENT/g)).toHaveLength(2);
		expect(await replyOfBen(next)).toBe("accepted");
		expect(await replyOfBen(sourceKey)).toBe("accepted");
	});

	it("asks again when they are at another time, and invites and tells whom the change adds and takes off", async () => {
		const sourceKey = await create("Dance");
		await runQueued();
		await accept("Dance");
		await runQueued();
		sent.length = 0;
		const { attendees } = await own(sourceKey);
		const next = await change(
			sourceKey,
			{ scope: "following", at: week(3) },
			{
				start: week(3, 20),
				end: week(3, 22),
				attendees: [attendees.find(({ name }) => name === "Ben Example")!.id],
				people: [persons.cleo],
				addresses: [],
			},
		);
		await runQueued();
		expect(await replyOfBen(next)).toBeUndefined();
		expect(await replyOfBen(sourceKey)).toBe("accepted");
		const about = (address: string) =>
			sent.filter(({ to }) => to === address).map(({ text }) => text);
		expect(about("ben@example.org")).toHaveLength(1);
		// Gus is not invited to the new series: the old one ends for him.
		expect(about("guest@example.com")).toHaveLength(1);
		expect(about("guest@example.com")[0]).toContain("until");
		expect(about("cleo@example.net")).toHaveLength(1);
	});

	it("is a change of the whole series from its first date on", async () => {
		const sourceKey = await create("Judo");
		expect(
			await change(
				sourceKey,
				{ scope: "following", at: week(0) },
				{ title: "Karate" },
			),
		).toBe(sourceKey);
		// Nobody was told of the first version, so everybody gets an invitation.
		await runQueued();
		expect(sent.map(({ subject }) => subject)).toEqual([
			expect.stringContaining("Einladung"),
			expect.stringContaining("Invitation"),
		]);
	});

	it("cancels them, and tells who was invited until when", async () => {
		const sourceKey = await create("Rugby");
		await runQueued();
		sent.length = 0;
		await act("cancelEvent", {
			sourceKey,
			scope: "following",
			at: week(1),
		});
		await runQueued();
		expect((await own(sourceKey)).dates).toHaveLength(1);
		expect(copiesOn(ana, "Rugby")[0]).toContain("UNTIL=");
		expect(sent).toHaveLength(2);
	});

	it("tells once of two ends in a row", async () => {
		const sourceKey = await create("Rowing");
		await runQueued();
		sent.length = 0;
		for (const at of [week(3), week(1)]) {
			await act("cancelEvent", { sourceKey, scope: "following", at });
		}
		await runQueued();
		expect(sent).toHaveLength(2);
	});

	it("tells of an end although no date is left to come", async () => {
		// The series began in the past; only its later dates were to come.
		const start = FIRST.subtract({ weeks: 6 });
		const sourceKey = await create("Bridge", {
			start: start.toString(),
			end: undefined,
			rule: WEEKLY,
		});
		await runQueued();
		const token = /token=([\w-]+)/.exec(sent[1]!.text)![1]!;
		sent.length = 0;
		const { dates } = await own(sourceKey);
		await act("cancelEvent", {
			sourceKey,
			scope: "following",
			at: dates[0]!.at,
		});
		await runQueued();
		expect(sent).toHaveLength(2);
		expect(sent[1]!.text).toContain("until");
		// There is nothing left to answer, and nothing in the lists.
		expect(sent[1]!.text).not.toContain("token=");
		expect((await lists(ANA)).created.map(({ title }) => title)).not.toContain(
			"Bridge",
		);
		const page = await act<InvitationPageData>("invitation", { token }, NOBODY);
		expect(page.state).toBe("over");
		expect(page).not.toHaveProperty("when");
		const ended = await api().getEvent(sourceKey);
		expect(ended?.event.recurrence?.rule).toContain("UNTIL");
	});
});

describe("changing a whole event", () => {
	it("changes what the form says, and keeps the dates that differ", async () => {
		const sourceKey = await create("Tennis");
		await runQueued();
		await accept("Tennis");
		await act("cancelEvent", { sourceKey, scope: "this", at: week(1) });
		await runQueued();
		sent.length = 0;
		await change(
			sourceKey,
			{ scope: "all" },
			{ start: week(0, 17), end: week(0, 19), description: "Bring balls" },
		);
		await runQueued();
		expect(await api().getEvent(sourceKey)).toMatchObject({
			sourceKey,
			calendarId,
			createdBy: "u-ana",
			timeZone: "UTC",
			event: {
				description: "Bring balls",
				start: FIRST.with({ hour: 17 }),
				recurrence: {
					exceptions: [{ at: FIRST.add({ weeks: 1 }).with({ hour: 17 }) }],
				},
			},
		});
		// Another time: everybody is asked again.
		expect(await replyOfBen(sourceKey)).toBeUndefined();
		expect(sent).toHaveLength(2);
	});

	it("shows the form every field, and the zone when the reader is in another one", async () => {
		const sourceKey = await create("Fishing", {
			location: "Pier",
			description: "Bring rods",
			// An address without a name, which the new part of a series takes over.
			addresses: [{ address: "plain@example.com" }],
		});
		expect(await own(sourceKey)).toMatchObject({
			location: "Pier",
			description: "Bring rods",
			attendees: [{ name: "Ben Example" }, { name: "plain@example.com" }],
		});
		const next = await change(
			sourceKey,
			{ scope: "following", at: week(1) },
			{},
		);
		// To the attendees, somebody without a name is a guest.
		expect(
			(await api().getEvent(next))!.attendees.map(({ name }) => name),
		).toEqual(["Ben Example", "Guest"]);

		// The event is in the zone of its context, and its creator now reads in another one.
		expect(await own(sourceKey)).not.toHaveProperty("timeZone");
		await host
			.db(CAL)
			.update(sourceEvent)
			.set({ context: { typeId: "type-berlin" } })
			.where(eq(sourceEvent.sourceKey, sourceKey));
		const spy = vi
			.spyOn(zones, "getTimezone")
			.mockImplementation(async (context) =>
				context?.typeId === undefined ? "UTC" : "Europe/Berlin",
			);
		try {
			expect((await own(sourceKey)).timeZone).toBe("Europe/Berlin");
		} finally {
			spy.mockRestore();
		}
	});

	it("changes and cancels an event that does not repeat, and makes it repeat", async () => {
		const sourceKey = await create("Lunch", { rule: undefined });
		await runQueued();
		sent.length = 0;
		expect(await own(sourceKey)).toMatchObject({ title: "Lunch", dates: [] });
		await change(
			sourceKey,
			{ scope: "all" },
			{ title: "Dinner", rule: "FREQ=MONTHLY" },
		);
		await runQueued();
		expect(copiesOn(ana, "Dinner")[0]).toContain("RRULE:FREQ=MONTHLY");
		await act("cancelEvent", { sourceKey, scope: "all" });
		await runQueued();
		expect(copiesOn(ana, "Dinner")).toEqual([]);
		expect(sent.at(-1)!.subject).toContain("Cancelled");
		await expect(own(sourceKey)).rejects.toThrow("error_event_unknown");
	});

	it("is refused for somebody else, an older version, and a calendar that takes no changes", async () => {
		const sourceKey = await create("Poker");
		for (const attempt of [
			() => own(sourceKey, {}, BEN),
			() => act("cancelEvent", { sourceKey, scope: "all" }, BEN),
		]) {
			await expect(attempt()).rejects.toThrow("error_event_unknown");
		}
		await expect(
			change(sourceKey, { scope: "all" }, { revision: 99 }),
		).rejects.toThrow("error_event_changed");
		const push = (on: boolean) =>
			host
				.db(CAL)
				.update(calendar)
				.set({ push: on, isDefault: on })
				.where(eq(calendar.id, calendarId));
		await push(false);
		await expect(
			change(sourceKey, { scope: "all" }, { title: "Bluff" }),
		).rejects.toThrow("error_calendar_not_found");
		await expect(
			act("cancelEvent", { sourceKey, scope: "this", at: week(0) }),
		).rejects.toThrow("error_calendar_not_found");
		await push(true);
	});

	it("still works once its calendar is gone, for those who are invited", async () => {
		const sourceKey = await create("Quiz");
		await runQueued();
		sent.length = 0;
		await host
			.db(CAL)
			.update(sourceEvent)
			.set({ calendarId: null, createdBy: null, context: null })
			.where(eq(sourceEvent.sourceKey, sourceKey));
		await api().changeEvent({ sourceKey }, { title: "Pub quiz" });
		await api().cancelEvent({
			sourceKey,
			scope: "this",
			at: FIRST.add({ weeks: 1 }),
		});
		await api().changeEvent(
			{ sourceKey, scope: "following", at: FIRST.add({ weeks: 2 }) },
			{ attendees: [] },
		);
		await runQueued();
		expect(sent.map(({ to }) => to)).toEqual([
			"ben@example.org",
			"guest@example.com",
		]);
		expect(await api().getEvent(sourceKey)).not.toHaveProperty("createdBy");
	});
});

describe("other plugins", () => {
	it("see every version before it is stored, and may change or refuse it", async () => {
		const sourceKey = await create("Sauna");
		const seen: CalendarBeforeWrite[] = [];
		beforeWrite = (event) => {
			seen.push(event);
			return { location: "Lake" };
		};
		const next = await change(
			sourceKey,
			{ scope: "following", at: week(1) },
			{ title: "Swim" },
		);
		expect(
			seen.map(({ title, sourceKey: key, sender, createdBy }) => ({
				title,
				key,
				sender,
				createdBy,
			})),
		).toEqual([
			// The new series has no key yet.
			{ title: "Swim", key: undefined, sender: CAL, createdBy: "u-ana" },
			{ title: "Sauna", key: sourceKey, sender: CAL, createdBy: "u-ana" },
		]);
		expect((await api().getEvent(next))!.event.location).toBe("Lake");
		beforeWrite = () => {
			throw new HookAbort(messageReference("no") as never);
		};
		await expect(
			change(next, { scope: "all" }, { title: "Dive" }),
		).rejects.toThrow("no");
		await expect(
			act("cancelEvent", { sourceKey: next, scope: "this", at: week(1) }),
		).rejects.toThrow("no");
		expect((await api().getEvent(next))!.event.title).toBe("Swim");
	});

	it("find out when somebody else changed the event meanwhile", async () => {
		const sourceKey = await create("Race");
		let raced = false;
		beforeWrite = () => {
			if (!raced) {
				raced = true;
				return host
					.db(CAL)
					.update(sourceEvent)
					.set({ revision: 50 })
					.where(eq(sourceEvent.sourceKey, sourceKey)) as never;
			}
			return {};
		};
		await expect(
			api().changeEvent({ sourceKey }, { title: "Faster" }),
		).rejects.toThrow("error_event_changed");
	});

	it("change events with the rights of the user they act for", async () => {
		const sourceKey = await create("Climb");
		const as = <T>(id: string, run: () => Promise<T>) => club.asUser(id, run);
		await as("u-ana", async () => {
			await api().changeEvent(
				{ sourceKey },
				{
					attendees: [
						{ personId: persons.ben },
						{ address: "guest@example.com", name: "Gus" },
					],
				},
			);
			expect(await api().getEvent(sourceKey)).toBeDefined();
		});
		await as("u-ben", async () => {
			expect(await api().getEvent(sourceKey)).toBeUndefined();
			expect(await api().listDates(sourceKey)).toEqual([]);
			await expect(
				api().changeEvent({ sourceKey }, { title: "Mine" }),
			).rejects.toThrow("error_event_unknown");
		});
		// Whoever is not signed in reads and changes none.
		await host.as(NOBODY, async () => {
			expect(await api().getEvent(sourceKey)).toBeUndefined();
			expect(await api().listDates(sourceKey)).toEqual([]);
			await expect(
				api().changeEvent({ sourceKey }, { title: "Mine" }),
			).rejects.toThrow(AccessDenied);
			await expect(
				api().cancelEvent({ sourceKey, scope: "all" }),
			).rejects.toThrow(AccessDenied);
		});
		const single = await create("Hike", { rule: undefined });
		expect(await api().listDates(single)).toEqual([
			{ event: expect.objectContaining({ title: "Hike" }) },
		]);
	});
});
