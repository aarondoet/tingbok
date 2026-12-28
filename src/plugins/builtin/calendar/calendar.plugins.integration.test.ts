/* What other plugins do with the calendar: create single events, change or refuse events, and set reminders. */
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
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import { sourceEvent } from "./schema.ts";
import type {
	CalendarBeforeWrite,
	CalendarEventInput,
	NewCalendarEvent,
} from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CLUB = "example:club" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const KEY = `${CLUB}/training:1`;
const { m: texts } = sampleMessages("plugin_example_club_", [
	"title",
	"description",
	"training",
	"hall_closed",
]);

const beforeWrite =
	vi.fn<
		(event: CalendarBeforeWrite) => Partial<CalendarBeforeWrite> | undefined
	>();
const database = await useTestDatabase();
let host: TestHost;
let ana: FakeCaldav;
let ben: FakeCaldav;
let club: ServerContext;
/** The IDs of Ana's and Ben's calendars, by name. */
const ids = new Map<string, string>();

beforeAll(async () => {
	const calendars = (...names: string[]) =>
		names.map((name) => ({ name, displayName: name }));
	ana = await startFakeCaldav({
		username: "ana",
		password: "pw",
		calendars: calendars("work", "silent"),
	});
	ben = await startFakeCaldav({
		username: "ben",
		password: "pw",
		calendars: calendars("home"),
	});
	host = await createTestHost({
		database: databaseFromEnv(database.env),
		users: ["ana", "ben"].map((name) => ({
			id: `u-${name}`,
			name,
			email: `${name}@example.org`,
			locale: "en",
		})),
		// Ben may read calendars but not create events.
		permits: (actor, permission) =>
			!(actor.id === "u-ben" && permission === "builtin:calendar.create-event"),
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
			{
				manifest: definePlugin({
					id: "example:club",
					version: "1.0.0",
					apiVersion: "^0.0.0",
					title: texts.title as never,
					description: texts.description as never,
					dependencies: { required: { "builtin:calendar": "*" } },
				}),
				server: {
					actions: {},
					setup: (ctx: ServerContext) => {
						club = ctx;
						ctx.plugins.extend("builtin:calendar", (calendar) =>
							calendar.registerSourceKind({
								id: "training",
								label: texts.training as never,
								defaultEnabled: true,
							}),
						);
						ctx.hooks.before(
							"builtin:calendar/event.before-write",
							beforeWrite,
						);
					},
				} as never,
			},
		],
	});
	expect([...host.failures]).toEqual([]);
	for (const [actor, server] of [
		[ANA, ana],
		[BEN, ben],
	] as const) {
		const account = await act<{
			calendars: { id: string; displayName: string }[];
		}>(
			"saveAccount",
			{
				label: "Mine",
				provider: CALDAV,
				fields: {
					serverUrl: server.url,
					username: server === ana ? "ana" : "ben",
					password: "pw",
				},
			},
			actor,
		);
		for (const { id, displayName } of account.calendars) {
			ids.set(displayName, id);
			if (displayName === "silent") continue;
			await act(
				"setCalendar",
				{ calendarId: id, push: true, isDefault: true },
				actor,
			);
		}
	}
});
afterAll(async () => {
	await host?.close();
	await ana?.close();
	await ben?.close();
});
afterEach(() => vi.resetAllMocks());

const act = async <T = unknown>(
	name: string,
	input: object,
	actor: { kind: "user" | "system"; id?: string } = ANA,
) =>
	(await host
		.action(CAL, name)!
		.def.handler(input as never, { db: host.db(CAL), actor } as never)) as T;

/** The calendar's exports, as the club plugin gets them. */
const calendar = () => club.plugins.get("builtin:calendar")!;

/** The calendar text of the only object on a server that has this title. */
const textOf = (server: FakeCaldav, title: string) =>
	[...server.objects.values()]
		.map((item) => item.data)
		.find((data) => data.includes(`SUMMARY:${title}`));

let ran = 0;
/** Delivers the outbox and runs the queued jobs until nothing new is queued. */
async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (ran >= host.enqueued.length) return;
		const job = host.enqueued[ran]!;
		ran += 1;
		await host.runJob(CAL, job.name.split("/")[1]!, job.payload);
	}
}

const single = (
	title: string,
	details: Partial<NewCalendarEvent> = {},
): NewCalendarEvent => ({
	calendarId: ids.get("work")!,
	title,
	start: Temporal.PlainDateTime.from("2027-01-12T18:00:00"),
	...details,
});
const training = (
	details: Partial<CalendarEventInput> = {},
): CalendarEventInput => ({
	sourceKey: KEY,
	title: "Training",
	start: Temporal.PlainDateTime.from("2027-01-13T18:00:00"),
	audience: { users: ["u-ana"] },
	...details,
});

it("creates a single event with all its details, in the calendar's zone context", async () => {
	const { href } = await host.as(ANA, () =>
		calendar().createEvent(
			single("Lunch", {
				end: Temporal.PlainDateTime.from("2027-01-12T19:00:00"),
				description: "Bring bread",
				location: "Canteen",
				url: "https://example.org/lunch",
				status: "tentative",
				reminders: [
					{ minutesBefore: 10 },
					{ minutesBefore: 1440 },
					{ minutesBefore: 10 },
				],
			}),
		),
	);
	expect(href).toContain("/work/");
	const text = textOf(ana, "Lunch")!;
	for (const line of [
		"DESCRIPTION:Bring bread",
		"LOCATION:Canteen",
		"URL;VALUE=URI:https://example.org/lunch",
		"STATUS:TENTATIVE",
		"TRIGGER:-P1D",
		"TRIGGER:-PT10M",
	]) {
		expect(text).toContain(line);
	}
	// Each reminder once.
	expect(text.match(/BEGIN:VALARM/g)).toHaveLength(2);
	expect(beforeWrite).toHaveBeenCalledWith(
		expect.objectContaining({
			sender: CLUB,
			calendarId: ids.get("work"),
			createdBy: "u-ana",
			context: { userId: "u-ana" },
		}),
		expect.anything(),
	);
});

it("creates events only for whom the caller may, and at system level in any calendar that receives events", async () => {
	const nope = () => calendar().createEvent(single("Nope"));
	// Ben may not create events, and nobody is signed in.
	await expect(host.as(BEN, nope)).rejects.toThrow(AccessDenied);
	await expect(host.as({ kind: "anonymous" }, nope)).rejects.toThrow(
		AccessDenied,
	);
	// Ana may not write to Ben's calendar, nor anybody to one that receives nothing.
	await expect(
		host.as(ANA, () =>
			calendar().createEvent(single("Nope", { calendarId: ids.get("home")! })),
		),
	).rejects.toThrow("error_calendar_not_found");
	const silent = single("Nope", { calendarId: ids.get("silent")! });
	await expect(
		host.as(SYSTEM, () => calendar().createEvent(silent)),
	).rejects.toThrow("error_calendar_not_found");
	expect(textOf(ana, "Nope") ?? textOf(ben, "Nope")).toBeUndefined();

	await host.as(SYSTEM, () =>
		calendar().createEvent(
			single("From a job", { calendarId: ids.get("home")! }),
			{ userId: "u-ben" },
		),
	);
	await host.as(SYSTEM, () => calendar().createEvent(single("No context")));
	expect(textOf(ben, "From a job")).toBeDefined();
	expect(textOf(ana, "No context")).toBeDefined();
	expect(beforeWrite.mock.calls.map(([event]) => event.context)).toEqual([
		{ userId: "u-ben" },
		{},
	]);
});

it("lets a plugin change an event before it is written, also one typed into the form", async () => {
	beforeWrite.mockReturnValue({
		title: "Renamed",
		location: undefined,
		reminders: [{ minutesBefore: 0 }],
	});
	await act("createEvent", {
		calendarId: ids.get("work"),
		title: "Typed",
		start: "2027-01-14",
		allDay: true,
		location: "Hall",
	});
	expect(beforeWrite.mock.calls[0]![0]).toMatchObject({
		sender: CAL,
		title: "Typed",
		start: Temporal.PlainDate.from("2027-01-14"),
	});
	expect(textOf(ana, "Typed")).toBeUndefined();
	const text = textOf(ana, "Renamed")!;
	expect(text).toContain("DTSTART;VALUE=DATE:20270114");
	expect(text).not.toContain("LOCATION");
	expect(text).toContain("BEGIN:VALARM");
});

it("shows a refusal's reason to whoever creates the event, and writes nothing", async () => {
	beforeWrite.mockImplementation(() => {
		throw new HookAbort(texts.hall_closed as never);
	});
	const before = ana.objects.size;
	await expect(
		host.as(ANA, () => calendar().createEvent(single("Refused"))),
	).rejects.toThrow("hall_closed");
	expect(ana.objects.size).toBe(before);
});

it("passes a plugin's event with its audience, and writes it with the changes and reminders", async () => {
	beforeWrite.mockReturnValue({ audience: { users: ["u-ana", "u-ben"] } });
	expect(
		await calendar().upsertEvent(
			training({ reminders: [{ minutesBefore: 60 }] }),
			{ typeId: "t-1" },
		),
	).toEqual({});
	await runQueued();
	expect(beforeWrite.mock.calls[0]![0]).toMatchObject({
		sender: CLUB,
		sourceKey: KEY,
		audience: { users: ["u-ana"] },
		context: { typeId: "t-1" },
	});
	for (const server of [ana, ben]) {
		expect(textOf(server, "Training")).toContain("TRIGGER:-PT1H");
	}
	// The subscription feed carries the reminders too.
	const { url } = await act<{ url: string }>("rotateFeed", {});
	const feed = host
		.surfaces(CAL)
		.routes.find((route) => route.path === "/feed/:file")!;
	const answer = (await feed.route.handler(
		undefined as never,
		{
			db: host.db(CAL),
			actor: { kind: "anonymous" },
			params: { file: url.split("/").at(-1)! },
			headers: new Headers(),
		} as never,
	)) as Response;
	expect(await answer.text()).toContain("TRIGGER:-PT1H");
});

it("reaches nobody when a change removes the audience", async () => {
	beforeWrite.mockReturnValue({ audience: undefined });
	await calendar().upsertEvent(training());
	await runQueued();
	expect(textOf(ana, "Training")).toBeUndefined();
	expect(textOf(ben, "Training")).toBeUndefined();
});

it("removes an event that is refused later, and says why to its plugin", async () => {
	await calendar().upsertEvent(training());
	await runQueued();
	expect(textOf(ana, "Training")).toBeDefined();
	beforeWrite.mockImplementation(() => {
		throw new HookAbort(texts.hall_closed as never);
	});
	const answer = await calendar().upsertEvent(training({ title: "Moved" }));
	expect(answer.refused).toBe(texts.hall_closed);
	await runQueued();
	expect(textOf(ana, "Training") ?? textOf(ana, "Moved")).toBeUndefined();
	const [row] = await host
		.db(CAL)
		.select({ removed: sourceEvent.removed })
		.from(sourceEvent)
		.where(eq(sourceEvent.sourceKey, KEY));
	expect(row).toEqual({ removed: true });
});

it("fails without writing when a handler crashes or leaves an invalid event", async () => {
	const before = ana.objects.size;
	beforeWrite.mockImplementation(() => {
		throw new Error("the guard is broken");
	});
	await expect(calendar().upsertEvent(training())).rejects.toThrow(
		"the guard is broken",
	);
	beforeWrite.mockReset().mockReturnValue({ title: " " });
	await expect(calendar().upsertEvent(training())).rejects.toThrow();
	expect(ana.objects.size).toBe(before);
});

it.each([-1, 1.5, 40_321])(
	"refuses a reminder of %s minutes",
	async (minutesBefore) => {
		await expect(
			calendar().upsertEvent(training({ reminders: [{ minutesBefore }] })),
		).rejects.toThrow("A reminder is 0 to 40320 whole minutes");
	},
);
