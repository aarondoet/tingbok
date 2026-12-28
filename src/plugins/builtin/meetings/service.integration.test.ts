import type { PluginId } from "@tingbok/plugin-sdk";
import { definePlugin } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import type { Meeting } from "./model.ts";
import { meeting } from "./schema.ts";
import {
	audienceOf,
	type MeetingPorts,
	type MeetingTypeSettings,
	ensureRecurrences,
	EVENTS_PAGE,
	meetingUrlOf,
	nextMeetingsOf,
	UPCOMING_LIMIT,
	upcomingMeetingsOf,
	planMeetings,
	pushProtocolEvent,
	refreshUpcomingEvents,
	removeMissingMeetings,
	removeProtocolEvent,
} from "./service.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const MEETINGS = "builtin:meetings" as PluginId;
const CALENDAR = "builtin:calendar" as PluginId;
const BOARD = "type-board";
const SOURCE = "source-1";

const database = await useTestDatabase();
let host: TestHost;

/** A calendar stand-in the tests read: the events and removals the service asked for. */
const calendarCalls = {
	upserts: [] as Record<string, unknown>[],
	removes: [] as string[],
};

const calendarMessages = sampleMessages("plugin_builtin_calendar_", [
	"title",
	"description",
]);

const fakeCalendar: TestPlugin = {
	manifest: definePlugin({
		id: CALENDAR,
		version: "0.11.0",
		apiVersion: "^0.0.0",
		title: calendarMessages.m.title as never,
		description: calendarMessages.m.description as never,
	}),
	server: {
		actions: {},
		setup: () => ({
			upsertEvent: async (input: Record<string, unknown>) => {
				calendarCalls.upserts.push(input);
			},
			removeEvent: async (sourceKey: string) => {
				calendarCalls.removes.push(sourceKey);
			},
			registerSourceKind: () => {},
			attendeesOf: async () => [],
		}),
	} as never,
};

beforeAll(async () => {
	const manifest = await import("./manifest.ts");
	const server = await import("./server.ts");
	host = await createTestHost({
		plugins: [
			fakeCalendar,
			{
				manifest: manifest.default,
				server: server.default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		protocols: [],
		types: [
			{
				id: BOARD,
				name: "Board",
				shortName: "Board",
				readers: { everyone: true, groups: [] },
			},
			{
				id: "type-open",
				name: "Open",
				readers: { everyone: false, groups: ["staff"] },
			},
		],
	});
	expect([...host.failures]).toEqual([]);
	return async () => host.close();
});

/** Fake protocol services whose planned protocols can be made started, and whose texts can be set. */
function fakeProtocols() {
	const statuses = new Map<string, string>();
	const texts = new Map<string, string | undefined>();
	const protocols = {
		statuses,
		texts,
		get: vi.fn(async (id: string) =>
			id === "missing"
				? undefined
				: {
						id,
						slug: `slug-${id}`,
						typeId: BOARD,
						date: Temporal.PlainDateTime.from("2027-01-10T19:00"),
						status: statuses.get(id) ?? "planned",
						hasInternal: false,
					},
		),
		readText: vi.fn(async (id: string) => texts.get(id)),
		find: vi.fn(
			async (): Promise<{ protocols: { id: string }[]; next?: string }> => ({
				protocols: [],
			}),
		),
		getType: vi.fn(async (typeId: string) =>
			typeId === "untyped"
				? undefined
				: { id: typeId, name: "Board", shortName: "B", anonymousRead: false },
		),
		editFrontMatter: vi.fn(async () => ({ changed: true })),
		create: vi.fn(async (input: { originKey: string }) => ({
			protocolId: "planned-new",
			created: input.originKey !== "",
		})),
		deletePlanned: vi.fn(async () => ({ deleted: true })),
	};
	return protocols;
}

const DEFAULTS: MeetingTypeSettings = {
	pushToCalendars: true,
	calendarAudience: "readers",
	calendarGroups: [],
	inviteExpected: false,
	defaultUrl: "",
	createAtCompile: true,
};

/** The ports of the service, over the test database and the given fakes. */
function portsWith(
	protocols: ReturnType<typeof fakeProtocols>,
	overrides: Partial<MeetingPorts> = {},
): MeetingPorts {
	return {
		db: host.db(MEETINGS),
		protocols: protocols as never,
		types: {
			readers: async () => ({ everyone: false, groups: ["staff"] }),
			readable: async () => [],
		},
		calendar: {
			upsertEvent: async (input: unknown) => {
				calendarCalls.upserts.push(input as Record<string, unknown>);
			},
			removeEvent: async (sourceKey: string) => {
				calendarCalls.removes.push(sourceKey);
			},
			registerSourceKind: () => {},
			attendeesOf: async () => [],
		} as never,
		expectedPeople: async () => [],
		typeSettings: async () => DEFAULTS,
		suppliedUrl: async () => undefined,
		recurrenceDaysAhead: async () => 14,
		timeZone: async () => "UTC",
		now: () => Temporal.Instant.from("2027-01-01T10:00:00Z"),
		...overrides,
	};
}

/** A meeting as the compile reads it. */
function meetingOf(id: string, data: Partial<Meeting["data"]> = {}): Meeting {
	return { id, data: { date: "2027-02-01 19:00", agenda: [], ...data } };
}

async function clearLinks() {
	await host.db(MEETINGS).delete(meeting);
}

describe("planning the meetings of a protocol", () => {
	it("creates a planned protocol without a location, and leaves a started one alone", async () => {
		await clearLinks();
		const protocols = fakeProtocols();
		const ports = portsWith(protocols);
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-10")],
		});
		expect(protocols.create).toHaveBeenCalledWith(
			expect.objectContaining({
				frontMatter: {},
				originKey: "builtin:meetings/meeting:N-10",
			}),
		);
		protocols.statuses.set("planned-new", "in-progress");
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-10", { date: "2027-03-01", location: "Hall" })],
		});
		expect(protocols.editFrontMatter).not.toHaveBeenCalled();
		const [row] = await host.db(MEETINGS).select().from(meeting);
		expect(row).toMatchObject({
			id: "N-10",
			date: "2027-03-01",
			location: "Hall",
		});
	});

	it("follows a planned protocol's date and location, and passes a location to a new one", async () => {
		await clearLinks();
		const protocols = fakeProtocols();
		const ports = portsWith(protocols);
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-11", { location: "Room 2", title: "Budget" })],
		});
		expect(protocols.create).toHaveBeenCalledWith(
			expect.objectContaining({ frontMatter: { location: "Room 2" } }),
		);
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-11", { date: "2027-02-08 18:00" })],
		});
		expect(protocols.editFrontMatter).toHaveBeenCalledWith({
			protocolId: "planned-new",
			key: "date",
			change: expect.any(Function),
		});
		expect(protocols.editFrontMatter).toHaveBeenCalledWith({
			protocolId: "planned-new",
			key: "location",
			change: expect.any(Function),
		});
	});
});

describe("removing the meetings a protocol no longer holds", () => {
	it("deletes a planned protocol, keeps a started one, and drops a row without one", async () => {
		await clearLinks();
		const db = host.db(MEETINGS);
		await db.insert(meeting).values([
			{
				id: "N-20",
				sourceProtocolId: SOURCE,
				typeId: BOARD,
				plannedProtocolId: "planned-a",
				date: "2027-02-01",
				title: null,
				location: null,
			},
			{
				id: "N-21",
				sourceProtocolId: SOURCE,
				typeId: BOARD,
				plannedProtocolId: "planned-b",
				date: "2027-02-01",
				title: null,
				location: null,
			},
			{
				id: "N-22",
				sourceProtocolId: SOURCE,
				typeId: BOARD,
				plannedProtocolId: null,
				date: "2027-02-01",
				title: null,
				location: null,
			},
			{
				id: "N-23",
				sourceProtocolId: "other",
				typeId: BOARD,
				plannedProtocolId: "planned-c",
				date: "2027-02-01",
				title: null,
				location: null,
			},
		]);
		const protocols = fakeProtocols();
		protocols.statuses.set("planned-b", "in-progress");
		await removeMissingMeetings(portsWith(protocols), {
			protocolId: SOURCE,
			presentIds: ["N-99"],
		});
		expect(protocols.deletePlanned).toHaveBeenCalledTimes(1);
		expect(protocols.deletePlanned).toHaveBeenCalledWith("planned-a");
		// Every row of the protocol goes (a started one only loses its link); another protocol's row stays.
		const left = await db.select().from(meeting);
		expect(left.map((row) => row.id)).toEqual(["N-23"]);
	});
});

describe("the next meetings of a protocol", () => {
	it("lists only meetings whose planned protocol is still planned, soonest first", async () => {
		await clearLinks();
		const db = host.db(MEETINGS);
		await db.insert(meeting).values([
			{
				id: "N-30",
				sourceProtocolId: "card",
				typeId: BOARD,
				plannedProtocolId: "planned-late",
				date: "2027-05-01 18:00",
				title: "Late",
				location: "Hall",
			},
			{
				id: "N-31",
				sourceProtocolId: "card",
				typeId: BOARD,
				plannedProtocolId: "planned-early",
				date: "2027-04-01",
				title: null,
				location: null,
			},
			{
				id: "N-32",
				sourceProtocolId: "card",
				typeId: BOARD,
				plannedProtocolId: "planned-started",
				date: "2027-03-01",
				title: null,
				location: null,
			},
			{
				id: "N-33",
				sourceProtocolId: "card",
				typeId: BOARD,
				plannedProtocolId: null,
				date: "2027-03-02",
				title: null,
				location: null,
			},
		]);
		const protocols = fakeProtocols();
		protocols.statuses.set("planned-started", "in-progress");
		const found = await nextMeetingsOf(portsWith(protocols), "card");
		expect(found).toEqual([
			{
				meetingId: "N-31",
				date: "2027-04-01",
				plannedProtocolId: "planned-early",
				slug: "slug-planned-early",
			},
			{
				meetingId: "N-30",
				date: "2027-05-01 18:00",
				title: "Late",
				location: "Hall",
				plannedProtocolId: "planned-late",
				slug: "slug-planned-late",
			},
		]);
	});
});

describe("the upcoming meetings", () => {
	it("lists the planned meetings of the given types from today, soonest first, and leaves out the rest", async () => {
		await clearLinks();
		const db = host.db(MEETINGS);
		const row = (
			id: string,
			typeId: string,
			plannedProtocolId: string | null,
			date: string,
		) => ({
			id,
			sourceProtocolId: "upcoming",
			typeId,
			plannedProtocolId,
			date,
			title: null,
			location: null,
		});
		await db
			.insert(meeting)
			.values([
				row("N-40", BOARD, "up-late", "2027-05-01 18:00"),
				row("N-41", BOARD, "up-today", "2027-01-01 09:00"),
				row("N-42", BOARD, "up-past", "2026-12-31"),
				row("N-43", "other-type", "up-other", "2027-03-01"),
				row("N-44", BOARD, "up-started", "2027-03-02"),
				row("N-45", BOARD, null, "2027-03-03"),
			]);
		const protocols = fakeProtocols();
		protocols.statuses.set("up-started", "in-progress");
		const found = await upcomingMeetingsOf(portsWith(protocols), [BOARD]);
		expect(found.map((item) => item.meetingId)).toEqual(["N-41", "N-40"]);
		expect(found[0]).toEqual({
			meetingId: "N-41",
			date: "2027-01-01 09:00",
			plannedProtocolId: "up-today",
			slug: "slug-up-today",
		});
		expect(await upcomingMeetingsOf(portsWith(protocols), [])).toEqual([]);
	});

	it("lists at most the dashboard's limit", async () => {
		await clearLinks();
		const db = host.db(MEETINGS);
		await db.insert(meeting).values(
			Array.from({ length: UPCOMING_LIMIT + 2 }, (_, index) => ({
				id: `N-${60 + index}`,
				sourceProtocolId: "upcoming",
				typeId: BOARD,
				plannedProtocolId: `up-many-${index}`,
				date: `2027-06-${String(index + 1).padStart(2, "0")}`,
				title: null,
				location: null,
			})),
		);
		const found = await upcomingMeetingsOf(portsWith(fakeProtocols()), [BOARD]);
		expect(found).toHaveLength(UPCOMING_LIMIT);
		expect(found[0]!.date).toBe("2027-06-01");
	});
});

describe("the calendar event of a protocol", () => {
	it("is written as tentative while the protocol is planned, with the meeting's title and location", async () => {
		await clearLinks();
		await host.db(MEETINGS).insert(meeting).values({
			id: "N-40",
			sourceProtocolId: SOURCE,
			typeId: BOARD,
			plannedProtocolId: "planned-cal",
			date: "2027-02-01",
			title: "Budget",
			location: null,
		});
		const protocols = fakeProtocols();
		protocols.texts.set("planned-cal", '---\nlocation: "Room 9"\n---\n');
		calendarCalls.upserts.length = 0;
		await pushProtocolEvent(portsWith(protocols), "planned-cal");
		expect(calendarCalls.upserts).toEqual([
			expect.objectContaining({
				title: "Budget",
				location: "Room 9",
				status: "tentative",
				start: expect.anything(),
			}),
		]);
	});

	it("starts when the text of the planned protocol says, and when the host says once it has begun", async () => {
		const protocols = fakeProtocols();
		const starts = async (text: string) => {
			protocols.texts.set("dated-cal", text);
			calendarCalls.upserts.length = 0;
			await pushProtocolEvent(portsWith(protocols), "dated-cal");
			return String(calendarCalls.upserts[0]!.start);
		};
		const moved = "---\ndate: 2027-02-03 18:30\n---\n";
		expect(await starts(moved)).toBe("2027-02-03T18:30:00");
		// Without a readable date it stays with the date of the host.
		expect(await starts("---\nlocation: Room 9\n---\n")).toBe(
			"2027-01-10T19:00:00",
		);
		expect(await starts("---\nlocation: [\n---\n")).toBe("2027-01-10T19:00:00");
		protocols.statuses.set("dated-cal", "in-progress");
		expect(await starts(moved)).toBe("2027-01-10T19:00:00");
	});

	it("uses the type's name and the protocol's slug when the meeting has no title, and writes confirmed for a started protocol", async () => {
		calendarCalls.upserts.length = 0;
		const protocols = fakeProtocols();
		protocols.statuses.set("started-cal", "in-progress");
		await pushProtocolEvent(portsWith(protocols), "started-cal");
		expect(calendarCalls.upserts).toEqual([
			expect.objectContaining({ title: "Board", status: "confirmed" }),
		]);
		expect(calendarCalls.upserts[0]).not.toHaveProperty("location");
	});

	it("falls back to the slug for an unknown type and reads no location from a text without front matter", async () => {
		calendarCalls.upserts.length = 0;
		const protocols = fakeProtocols();
		protocols.get.mockResolvedValueOnce({
			id: "untyped-cal",
			slug: "slug-untyped",
			typeId: "untyped",
			date: Temporal.PlainDateTime.from("2027-01-10T00:00"),
			status: "draft",
			hasInternal: false,
		});
		protocols.texts.set("untyped-cal", "no front matter");
		await pushProtocolEvent(portsWith(protocols), "untyped-cal");
		expect(calendarCalls.upserts[0]).toMatchObject({ title: "slug-untyped" });
		expect(calendarCalls.upserts[0]).not.toHaveProperty("location");
	});

	it("ignores a front matter that is not a mapping, and an empty location", async () => {
		const protocols = fakeProtocols();
		for (const text of [
			"---\n- a\n---\n",
			'---\nlocation: ""\n---\n',
			"---\nlocation: 4\n---\n",
		]) {
			calendarCalls.upserts.length = 0;
			protocols.texts.set("odd-cal", text);
			await pushProtocolEvent(portsWith(protocols), "odd-cal");
			expect(calendarCalls.upserts[0]).not.toHaveProperty("location");
		}
		calendarCalls.upserts.length = 0;
		protocols.texts.set("odd-cal", "---\nnull\n---\n");
		await pushProtocolEvent(portsWith(protocols), "odd-cal");
		expect(calendarCalls.upserts[0]).not.toHaveProperty("location");
		protocols.texts.set("odd-cal", undefined);
		calendarCalls.upserts.length = 0;
		await pushProtocolEvent(portsWith(protocols), "odd-cal");
		expect(calendarCalls.upserts[0]).not.toHaveProperty("location");
	});

	it("removes the event of a protocol that does not exist, and of one with pushes switched off", async () => {
		const protocols = fakeProtocols();
		calendarCalls.removes.length = 0;
		await pushProtocolEvent(portsWith(protocols), "missing");
		expect(calendarCalls.removes).toEqual([`builtin:meetings/meeting:missing`]);
		calendarCalls.removes.length = 0;
		await pushProtocolEvent(
			portsWith(protocols, {
				typeSettings: async () => ({ ...DEFAULTS, pushToCalendars: false }),
			}),
			"off-cal",
		);
		expect(calendarCalls.removes).toEqual([`builtin:meetings/meeting:off-cal`]);
	});

	it("does nothing without the calendar plugin, and drops the links of a removed event", async () => {
		const protocols = fakeProtocols();
		const ports = portsWith(protocols, { calendar: undefined });
		calendarCalls.upserts.length = 0;
		await pushProtocolEvent(ports, "nocal");
		expect(calendarCalls.upserts).toEqual([]);
		await removeProtocolEvent(ports, "nocal");
		await removeProtocolEvent(portsWith(protocols), "nocal");
		expect(calendarCalls.removes).toContain("builtin:meetings/meeting:nocal");
	});
});

describe("the people a meeting invites", () => {
	const KEY = "builtin:meetings/meeting:p-1";
	/** A calendar that has the given attendees, and what is asked of it. */
	function withAttendees(
		attendees: { personId?: string }[],
		settings: Partial<MeetingTypeSettings>,
		status = "planned",
	) {
		const calls: unknown[][] = [];
		const protocols = fakeProtocols();
		protocols.statuses.set("p-1", status);
		const ports = portsWith(protocols, {
			expectedPeople: async () => [{ personId: "P-1" }, { personId: "P-2" }],
			typeSettings: async () => ({
				...DEFAULTS,
				inviteExpected: true,
				...settings,
			}),
			calendar: {
				upsertEvent: async (input: {
					audience: unknown;
					attendees?: unknown;
				}) => {
					calls.push(["upsert", input.audience, input.attendees]);
				},
				removeEvent: async (key: string, options: unknown) => {
					calls.push(["remove", key, options]);
				},
				attendeesOf: async () => attendees,
			} as never,
		});
		return { ports, calls };
	}
	const readers = { groups: ["staff"], sharedCalendar: true };

	it("are the expected members while it is planned", async () => {
		const { ports, calls } = withAttendees([], {});
		await pushProtocolEvent(ports, "p-1");
		expect(calls).toEqual([
			["upsert", readers, [{ personId: "P-1" }, { personId: "P-2" }]],
		]);
	});

	it("hear of it alone when meetings are not pushed to calendars", async () => {
		const { ports, calls } = withAttendees([], { pushToCalendars: false });
		await pushProtocolEvent(ports, "p-1");
		expect(calls).toEqual([
			["upsert", {}, [{ personId: "P-1" }, { personId: "P-2" }]],
		]);
	});

	it("stay the same once it has begun, and a meeting that was never planned invites nobody", async () => {
		const begun = withAttendees([{ personId: "P-9" }, {}], {}, "in-progress");
		await pushProtocolEvent(begun.ports, "p-1");
		expect(begun.calls).toEqual([["upsert", readers, [{ personId: "P-9" }]]]);
		const unplanned = withAttendees([], {}, "in-progress");
		await pushProtocolEvent(unplanned.ports, "p-1");
		expect(unplanned.calls).toEqual([["upsert", readers, undefined]]);
	});

	it("are withdrawn without a cancellation when the type stops inviting", async () => {
		const pushed = withAttendees([{ personId: "P-1" }], {
			inviteExpected: false,
		});
		await pushProtocolEvent(pushed.ports, "p-1");
		expect(pushed.calls).toEqual([
			["remove", KEY, { notify: false }],
			["upsert", readers, undefined],
		]);
		const neither = withAttendees([{ personId: "P-1" }], {
			inviteExpected: false,
			pushToCalendars: false,
		});
		await pushProtocolEvent(neither.ports, "p-1");
		expect(neither.calls).toEqual([["remove", KEY, { notify: false }]]);
	});
});

describe("the events of a type's coming protocols", () => {
	it("are written again by the current settings, a page at a time, from today in the instance zone", async () => {
		const protocols = fakeProtocols();
		protocols.find.mockResolvedValueOnce({
			protocols: [{ id: "first" }, { id: "second" }],
			next: "cursor",
		});
		const ports = portsWith(protocols, {
			timeZone: async () => "Pacific/Auckland",
			// Already the next day in Auckland.
			now: () => Temporal.Instant.from("2027-01-01T20:00:00Z"),
		});
		calendarCalls.upserts.length = 0;
		expect(await refreshUpcomingEvents(ports, { typeId: BOARD })).toBe(
			"cursor",
		);
		expect(calendarCalls.upserts.map((event) => event.sourceKey)).toEqual([
			"builtin:meetings/meeting:first",
			"builtin:meetings/meeting:second",
		]);
		expect(protocols.find).toHaveBeenLastCalledWith({
			typeId: BOARD,
			dateFrom: Temporal.PlainDate.from("2027-01-02"),
			limit: EVENTS_PAGE,
		});
		expect(
			await refreshUpcomingEvents(ports, { typeId: BOARD, after: "cursor" }),
		).toBeUndefined();
		expect(protocols.find).toHaveBeenLastCalledWith(
			expect.objectContaining({ after: "cursor" }),
		);
	});

	it("are removed once pushes are off, and nothing is read without the calendar plugin", async () => {
		const protocols = fakeProtocols();
		protocols.find.mockResolvedValue({ protocols: [{ id: "coming" }] });
		calendarCalls.removes.length = 0;
		await refreshUpcomingEvents(
			portsWith(protocols, {
				typeSettings: async () => ({ ...DEFAULTS, pushToCalendars: false }),
			}),
			{ typeId: BOARD },
		);
		expect(calendarCalls.removes).toEqual(["builtin:meetings/meeting:coming"]);
		protocols.find.mockClear();
		expect(
			await refreshUpcomingEvents(
				portsWith(protocols, { calendar: undefined }),
				{ typeId: BOARD },
			),
		).toBeUndefined();
		expect(protocols.find).not.toHaveBeenCalled();
	});
});

describe("the audience of a meeting's calendar event", () => {
	it("is the groups the settings name, or the groups or everyone of the readers", async () => {
		const protocols = fakeProtocols();
		const readers = (
			value: { everyone: boolean; groups: string[] } | undefined,
		) =>
			portsWith(protocols, {
				types: { readers: async () => value, readable: async () => [] },
			});
		expect(
			await audienceOf(readers(undefined), BOARD, {
				...DEFAULTS,
				calendarAudience: "groups",
				calendarGroups: ["board"],
			}),
		).toEqual({ groups: ["board"], sharedCalendar: true });
		expect(await audienceOf(readers(undefined), BOARD, DEFAULTS)).toEqual({
			sharedCalendar: true,
		});
		expect(
			await audienceOf(
				readers({ everyone: true, groups: ["board"] }),
				BOARD,
				DEFAULTS,
			),
		).toEqual({ everyone: true, sharedCalendar: true });
		expect(
			await audienceOf(
				readers({ everyone: false, groups: ["staff"] }),
				BOARD,
				DEFAULTS,
			),
		).toEqual({ groups: ["staff"], sharedCalendar: true });
	});
});

describe("the recurrence pass", () => {
	it("creates each occurrence once, skips a type without a recurrence, and says how many it created", async () => {
		const created: string[] = [];
		const protocols = fakeProtocols();
		protocols.create.mockImplementation(
			async (input: { originKey: string }) => {
				created.push(input.originKey);
				return {
					protocolId: `p-${created.length}`,
					// The first occurrence already exists; the pass creates the others.
					created: created.length > 1,
				};
			},
		);
		const ports = portsWith(protocols, {
			types: {
				readers: async () => undefined,
				readable: async () => [
					{ id: "plain", name: "Plain" },
					{
						id: BOARD,
						recurrence: {
							rrule: "FREQ=WEEKLY;BYDAY=TU",
							dtstart: "2027-01-05T19:00:00",
						},
					},
				],
			},
		});
		const count = await ensureRecurrences(ports);
		expect(created.length).toBeGreaterThan(0);
		expect(
			created.every((key) =>
				key.startsWith(`builtin:meetings/recurrence:${BOARD}:`),
			),
		).toBe(true);
		expect(count).toBe(created.length - 1);
	});
});

describe("the online meeting URL", () => {
	const withDefault = (protocols: ReturnType<typeof fakeProtocols>) =>
		portsWith(protocols, {
			typeSettings: async () => ({
				...DEFAULTS,
				defaultUrl: "https://meet.example.org/default",
			}),
		});

	it("is stored from the block, follows a change and pushes the event again", async () => {
		await clearLinks();
		const protocols = fakeProtocols();
		const ports = portsWith(protocols);
		calendarCalls.upserts.length = 0;
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-60", { url: "https://meet.example.org/a" })],
		});
		expect(await meetingUrlOf(ports, "planned-new")).toBe(
			"https://meet.example.org/a",
		);
		expect(calendarCalls.upserts).toEqual([
			expect.objectContaining({ url: "https://meet.example.org/a" }),
		]);
		// The same URL again writes no event; a changed one does.
		calendarCalls.upserts.length = 0;
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-60", { url: "https://meet.example.org/a" })],
		});
		expect(calendarCalls.upserts).toEqual([]);
		await planMeetings(ports, {
			protocolId: SOURCE,
			typeId: BOARD,
			meetings: [meetingOf("N-60", { url: "https://meet.example.org/b" })],
		});
		expect(calendarCalls.upserts).toEqual([
			expect.objectContaining({ url: "https://meet.example.org/b" }),
		]);
	});

	it("falls back to the type's default, also for a protocol without a meeting row", async () => {
		await clearLinks();
		const protocols = fakeProtocols();
		expect(
			await meetingUrlOf(portsWith(protocols), "planned-x"),
		).toBeUndefined();
		expect(await meetingUrlOf(withDefault(protocols), "planned-x")).toBe(
			"https://meet.example.org/default",
		);
		expect(
			await meetingUrlOf(withDefault(protocols), "missing"),
		).toBeUndefined();
	});

	it("is listed in the card and the dashboard, own or default", async () => {
		await clearLinks();
		await host
			.db(MEETINGS)
			.insert(meeting)
			.values([
				{
					id: "N-61",
					sourceProtocolId: "u",
					typeId: BOARD,
					plannedProtocolId: "u-own",
					date: "2027-03-01",
					url: "https://meet.example.org/own",
				},
				{
					id: "N-62",
					sourceProtocolId: "u",
					typeId: BOARD,
					plannedProtocolId: "u-default",
					date: "2027-03-02",
				},
			]);
		const ports = withDefault(fakeProtocols());
		const next = await nextMeetingsOf(ports, "u");
		expect(next.map((item) => item.url)).toEqual([
			"https://meet.example.org/own",
			"https://meet.example.org/default",
		]);
		const upcoming = await upcomingMeetingsOf(ports, [BOARD]);
		expect(upcoming.map((item) => item.url)).toEqual(
			next.map((item) => item.url),
		);
	});

	it("comes from another plugin when the block names none, before the type's default", async () => {
		await clearLinks();
		const plannedBy = (id: string, url?: string) => ({
			id,
			sourceProtocolId: "s",
			typeId: BOARD,
			plannedProtocolId: `s-${id}`,
			date: "2027-03-01",
			...(url === undefined ? {} : { url }),
		});
		await host
			.db(MEETINGS)
			.insert(meeting)
			.values([
				plannedBy("N-63", "https://meet.example.org/own"),
				plannedBy("N-64"),
			]);
		const asked: unknown[] = [];
		const ports: MeetingPorts = {
			...withDefault(fakeProtocols()),
			suppliedUrl: async (input) => {
				asked.push(input);
				return `https://rooms.example.org/${input.protocolId}`;
			},
		};
		const urls = [
			"https://meet.example.org/own",
			"https://rooms.example.org/s-N-64",
		];
		expect((await nextMeetingsOf(ports, "s")).map((item) => item.url)).toEqual(
			urls,
		);
		expect(
			(await upcomingMeetingsOf(ports, [BOARD])).map((item) => item.url),
		).toEqual(urls);
		expect(await meetingUrlOf(ports, "s-N-63")).toBe(urls[0]);
		// A protocol without a meeting row, such as one of a recurrence, is asked for as well.
		expect(await meetingUrlOf(ports, "recurring")).toBe(
			"https://rooms.example.org/recurring",
		);
		expect(asked.at(-1)).toEqual({ protocolId: "recurring", typeId: BOARD });
		calendarCalls.upserts.length = 0;
		await pushProtocolEvent(ports, "s-N-64");
		expect(calendarCalls.upserts[0]).toMatchObject({ url: urls[1] });
	});

	it("goes to the calendar event, but not to an event for everyone", async () => {
		await clearLinks();
		calendarCalls.upserts.length = 0;
		const protocols = fakeProtocols();
		await pushProtocolEvent(withDefault(protocols), "planned-e");
		expect(calendarCalls.upserts[0]).toMatchObject({
			url: "https://meet.example.org/default",
		});
		calendarCalls.upserts.length = 0;
		await pushProtocolEvent(
			{
				...withDefault(protocols),
				types: {
					readers: async () => ({ everyone: true, groups: [] }),
					readable: async () => [],
				},
			},
			"planned-e",
		);
		expect(calendarCalls.upserts[0]).not.toHaveProperty("url");
	});
});
