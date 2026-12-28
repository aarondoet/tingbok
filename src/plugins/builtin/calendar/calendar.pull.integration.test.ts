import { AccessDenied, type PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import {
	calendar as calendarTable,
	calendarEvent,
	link,
	sourceEvent,
} from "./schema.ts";
import { hashOf } from "./source.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const database = await useTestDatabase();

let host: TestHost;
let anaServer: FakeCaldav;
let plainServer: FakeCaldav;
/** The number of queued jobs already seen, so a call runs only the pull jobs queued after it. */
let seen = 0;

beforeAll(async () => {
	anaServer = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "work", displayName: "Work" }],
	});
	// A server without sync-collection: a client has to list the ETags instead.
	plainServer = await startFakeCaldav({
		username: "plain",
		password: "pw-plain",
		calendars: [{ name: "team", displayName: "Team" }],
		syncCollection: false,
	});
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			{ id: "u-ana", name: "Ana", email: "ana@example.org", locale: "en" },
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
		],
		userGroups: {},
		permits: (actor, permission) =>
			!(actor.id === "u-ana" && permission === "builtin:calendar.manage"),
	});
});

afterAll(async () => {
	await host?.close();
	await anaServer?.close();
	await plainServer?.close();
});

type Actor = { kind: "user" | "system" | "token" | "anonymous"; id?: string };

async function act<T = unknown>(
	name: string,
	input: Record<string, unknown>,
	actor: Actor = ANA,
): Promise<T> {
	const action = host.action(CAL, name);
	if (action === undefined) throw new Error(`no action ${name}`);
	return (await action.def.handler(
		input as never,
		{ db: host.db(CAL), actor } as never,
	)) as T;
}

function api(caller: PluginId = CONSUMER): CalendarExports {
	return host.access(caller).get(CAL) as CalendarExports;
}

/** Runs the pull jobs queued since the last call, once each: a pull queues the next one, which waits for its time. */
async function runPulls(): Promise<void> {
	const pending = host.enqueued
		.slice(seen)
		.filter((job) => job.name === `${CAL}/pull`);
	seen = host.enqueued.length;
	for (const job of pending) {
		await host.runJob(CAL, "pull", job.payload);
	}
}

/** The pull jobs queued since a count was taken. */
function pullsSince(count: number): number {
	return host.enqueued.slice(count).filter((job) => job.name === `${CAL}/pull`)
		.length;
}

/** One iCalendar object holding the given `VEVENT`s, each a list of component lines. */
function ics(...events: string[][]): string {
	return [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//test//EN",
		...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]),
		"END:VCALENDAR",
	].join("\r\n");
}

const RANGE = {
	from: Temporal.Instant.from("2027-03-01T00:00:00Z"),
	to: Temporal.Instant.from("2027-04-30T00:00:00Z"),
};

/** The id of a calendar by its display name, from the saved accounts. */
async function calendarNamed(name: string): Promise<string> {
	const calendars = await act<{ id: string; displayName: string }[]>(
		"calendars",
		{},
	);
	const found = calendars.find((item) => item.displayName === name);
	if (found === undefined) throw new Error(`no calendar ${name}`);
	return found.id;
}

describe("the pull into the mirror", () => {
	let workId: string;

	it("saves the account and enables the pull of its calendar", async () => {
		await act("saveAccount", {
			label: "Ana",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "pw-ana",
			},
		});
		workId = await calendarNamed("Work");
		const saved = await act<{ pull: boolean }>("setCalendar", {
			calendarId: workId,
			pull: true,
		});
		expect(saved.pull).toBe(true);
	});

	it("reads the server's events with their recurrences expanded", async () => {
		anaServer.externalWrite(
			"/dav/calendars/ana/work/standup.ics",
			ics([
				"UID:standup@x",
				"DTSTART;TZID=Europe/Berlin:20270315T090000",
				"DTEND;TZID=Europe/Berlin:20270315T093000",
				"RRULE:FREQ=WEEKLY;COUNT=4",
				"SUMMARY:Standup",
			]),
		);
		anaServer.externalWrite(
			"/dav/calendars/ana/work/lunch.ics",
			ics(["UID:lunch@x", "DTSTART:20270401T120000Z", "SUMMARY:Lunch"]),
		);
		await runPulls();
		const events = await api().listEvents({
			userId: "u-ana",
			calendarIds: [workId],
			...RANGE,
		});
		const standups = events.filter((event) => event.title === "Standup");
		// 09:00 wall-clock in Berlin: for a reader in UTC 08:00 before the spring change and 07:00 after it.
		expect(standups.map((event) => [event.start, event.end])).toEqual([
			["2027-03-15T08:00:00", "2027-03-15T08:30:00"],
			["2027-03-22T08:00:00", "2027-03-22T08:30:00"],
			["2027-03-29T07:00:00", "2027-03-29T07:30:00"],
			["2027-04-05T07:00:00", "2027-04-05T07:30:00"],
		]);
		expect(standups.map((event) => event.startsAt)).toEqual([
			"2027-03-15T08:00:00Z",
			"2027-03-22T08:00:00Z",
			"2027-03-29T07:00:00Z",
			"2027-04-05T07:00:00Z",
		]);
		const lunch = events.find((event) => event.title === "Lunch");
		expect(lunch?.startsAt).toBe("2027-04-01T12:00:00Z");
		expect(lunch?.calendar).toEqual({
			id: workId,
			name: "Work",
			scope: "user",
		});
		expect(lunch?.flagged).toBe(false);
	});

	it("pulls incrementally: a sync-collection report and only the changed object's download", async () => {
		const reports = anaServer.syncReports;
		const gets = anaServer.requests.filter((r) => r.method === "GET").length;
		anaServer.externalWrite(
			"/dav/calendars/ana/work/dentist.ics",
			ics([
				"UID:dentist@x",
				"DTSTART;VALUE=DATE:20270410",
				"DTEND;VALUE=DATE:20270412",
				"SUMMARY:Dentist",
			]),
		);
		await runPulls();
		expect(anaServer.syncReports).toBe(reports + 1);
		expect(anaServer.requests.filter((r) => r.method === "GET").length).toBe(
			gets + 1,
		);
		const dentist = (
			await api().listEvents({
				userId: "u-ana",
				calendarIds: [workId],
				...RANGE,
			})
		).filter((event) => event.title === "Dentist");
		expect(dentist).toHaveLength(1);
		expect(dentist[0]).toMatchObject({
			allDay: true,
			start: "2027-04-10",
			end: "2027-04-11",
		});
	});

	it("drops a removed object and replaces a changed one", async () => {
		anaServer.externalRemove("/dav/calendars/ana/work/lunch.ics");
		anaServer.externalWrite(
			"/dav/calendars/ana/work/dentist.ics",
			ics([
				"UID:dentist@x",
				"DTSTART;VALUE=DATE:20270411",
				"SUMMARY:Dentist moved",
			]),
		);
		await runPulls();
		const titles = (
			await api().listEvents({
				userId: "u-ana",
				calendarIds: [workId],
				...RANGE,
			})
		).map((event) => event.title);
		expect(titles).not.toContain("Lunch");
		expect(titles).not.toContain("Dentist");
		expect(titles).toContain("Dentist moved");
	});

	it("applies an override of one occurrence and leaves its master's occurrence out", async () => {
		anaServer.externalWrite(
			"/dav/calendars/ana/work/standup.ics",
			ics(
				[
					"UID:standup@x",
					"DTSTART;TZID=Europe/Berlin:20270315T090000",
					"DTEND;TZID=Europe/Berlin:20270315T093000",
					"RRULE:FREQ=WEEKLY;COUNT=4",
					"SUMMARY:Standup",
				],
				[
					"UID:standup@x",
					"RECURRENCE-ID;TZID=Europe/Berlin:20270322T090000",
					"DTSTART;TZID=Europe/Berlin:20270322T110000",
					"DTEND;TZID=Europe/Berlin:20270322T113000",
					"SUMMARY:Standup moved",
				],
			),
		);
		await runPulls();
		const titles = (
			await api().listEvents({
				userId: "u-ana",
				calendarIds: [workId],
				...RANGE,
			})
		)
			.map((event) => event.title)
			.filter((title) => title.startsWith("Standup"));
		expect(titles.filter((title) => title === "Standup")).toHaveLength(3);
		expect(titles.filter((title) => title === "Standup moved")).toHaveLength(1);
	});

	it("refuses a caller who may not read calendars", async () => {
		await expect(
			host.as({ kind: "anonymous" }, () =>
				api().listEvents({ calendarIds: [], ...RANGE }),
			),
		).rejects.toThrow(AccessDenied);
		// Nor may a caller ask for somebody else's.
		await expect(
			host.as({ kind: "user", id: "u-ben" }, () =>
				api().listEvents({ userId: "u-ana", calendarIds: [workId], ...RANGE }),
			),
		).rejects.toThrow(AccessDenied);
	});

	it("refuses another user's calendar, a missing one, and a read with no user for a private one", async () => {
		await expect(
			api().listEvents({ userId: "u-ben", calendarIds: [workId], ...RANGE }),
		).rejects.toThrow("error_calendar_not_found");
		await expect(
			api().listEvents({ calendarIds: [workId], ...RANGE }),
		).rejects.toThrow("error_calendar_not_found");
		await expect(
			api().listEvents({ userId: "u-ana", calendarIds: ["missing"], ...RANGE }),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("answers from the mirror at once and queues a refresh of a stale one", async () => {
		await host
			.db(CAL)
			.update(calendarTable)
			.set({ pulledAt: "2020-01-01T00:00:00Z" })
			.where(eq(calendarTable.id, workId));
		const queued = host.enqueued.length;
		const events = await api().listEvents({
			userId: "u-ana",
			calendarIds: [workId],
			...RANGE,
		});
		// The mirror is read as it is: the old copy still answers.
		expect(events.length).toBeGreaterThan(0);
		expect(pullsSince(queued)).toBe(1);
		// Another reader on the same slot queues nothing new (the key deduplicates in the queue).
		const again = host.enqueued.length;
		await api().listEvents({
			userId: "u-ana",
			calendarIds: [workId],
			...RANGE,
		});
		expect(pullsSince(again)).toBe(1);
	});

	it("flags an app-owned event whose server copy was changed outside the app", async () => {
		const sourceKey = "example:meetings/meeting:m-1";
		const href = "/dav/calendars/ana/work/app.ics";
		const text = ics([
			"UID:app@x",
			"DTSTART:20270420T100000Z",
			"SUMMARY:From the app",
		]);
		anaServer.externalWrite(href, text);
		await runPulls();
		const written = anaServer.objects.get(href)!;
		await host.db(CAL).insert(sourceEvent).values({
			sourceKey,
			pluginId: "example:meetings",
			kind: "meeting",
			payload: {},
			audience: {},
			context: null,
			payloadHash: "h",
			removed: false,
			updatedAt: "2027-01-01T00:00:00Z",
		});
		await host
			.db(CAL)
			.insert(link)
			.values({
				id: "link-app-1",
				sourceKey,
				calendarId: workId,
				uid: "app@x",
				href: new URL(href, anaServer.url).toString(),
				etag: written.etag,
				lastPushedHash: hashOf(text),
				state: "synced",
				createdAt: "2027-01-01T00:00:00Z",
				updatedAt: "2027-01-01T00:00:00Z",
			});
		anaServer.externalWrite(
			href,
			text.replace("From the app", "Changed in the calendar"),
		);
		await host
			.db(CAL)
			.update(calendarTable)
			.set({ pulledAt: "2020-01-01T00:00:00Z" })
			.where(eq(calendarTable.id, workId));
		await runPulls();
		const [after] = await host
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.id, "link-app-1"));
		expect(after?.state).toBe("externally_modified");
		const flagged = (
			await api().listEvents({
				userId: "u-ana",
				calendarIds: [workId],
				...RANGE,
			})
		).find((event) => event.title === "Changed in the calendar");
		expect(flagged?.flagged).toBe(true);
	});

	it("keeps one copy of an event when two pulls run at once", async () => {
		anaServer.externalWrite(
			"/dav/calendars/ana/work/once.ics",
			ics(["UID:once@x", "DTSTART:20270501T100000Z", "SUMMARY:Once"]),
		);
		await Promise.all([
			host.runJob(CAL, "pull", { calendarId: workId }),
			host.runJob(CAL, "pull", { calendarId: workId }),
		]);
		const rows = await host
			.db(CAL)
			.select()
			.from(calendarEvent)
			.where(eq(calendarEvent.calendarId, workId));
		expect(rows.filter((row) => row.uid === "once@x")).toHaveLength(1);
	});
});

describe("the pull on a server without sync-collection", () => {
	let teamId: string;

	it("lists the ETags, pulls the new object, and drops the one the listing no longer names", async () => {
		await act("saveAccount", {
			label: "Plain",
			provider: CALDAV,
			fields: {
				serverUrl: plainServer.url,
				username: "plain",
				password: "pw-plain",
			},
		});
		teamId = await calendarNamed("Team");
		await act("setCalendar", { calendarId: teamId, pull: true });
		plainServer.externalWrite(
			"/dav/calendars/plain/team/offsite.ics",
			ics(["UID:offsite@x", "DTSTART:20270601T080000Z", "SUMMARY:Offsite"]),
		);
		await runPulls();
		const found = await api().listEvents({
			userId: "u-ana",
			calendarIds: [teamId],
			from: Temporal.Instant.from("2027-05-01T00:00:00Z"),
			to: Temporal.Instant.from("2027-07-01T00:00:00Z"),
		});
		expect(found.map((event) => event.title)).toEqual(["Offsite"]);
		plainServer.externalRemove("/dav/calendars/plain/team/offsite.ics");
		await runPulls();
		const rows = await host
			.db(CAL)
			.select()
			.from(calendarEvent)
			.where(eq(calendarEvent.calendarId, teamId));
		expect(rows).toHaveLength(0);
	});
});

/** An instant as the iCalendar text of a UTC time, `20270101T100000Z`. */
function icsTime(instant: Temporal.Instant): string {
	return instant.toString({ fractionalSecondDigits: 0 }).replace(/[-:]/g, "");
}

describe("reading events at the edges of a range", () => {
	it("includes what overlaps the range, leaves out what ends at its start or starts after its end, and orders ties by id", async () => {
		const workId = await calendarNamed("Work");
		const put = (name: string, lines: string[]) =>
			anaServer.externalWrite(
				`/dav/calendars/ana/work/${name}.ics`,
				ics(lines),
			);
		put("before", [
			"UID:before@x",
			"DTSTART:20270201T100000Z",
			"DTEND:20270201T110000Z",
			"SUMMARY:Before",
		]);
		put("ends-at-from", [
			"UID:ends@x",
			"DTSTART:20270228T230000Z",
			"DTEND:20270301T000000Z",
			"SUMMARY:Ends at the start",
		]);
		put("zero-at-from", [
			"UID:zero@x",
			"DTSTART:20270301T000000Z",
			"SUMMARY:Zero at the start",
		]);
		put("after-to", [
			"UID:after@x",
			"DTSTART:20270430T120000Z",
			"SUMMARY:After the end",
		]);
		put("tie-b", ["UID:tie-b@x", "DTSTART:20270315T120000Z", "SUMMARY:Tie B"]);
		put("tie-a", ["UID:tie-a@x", "DTSTART:20270315T120000Z", "SUMMARY:Tie A"]);
		put("first", ["UID:first@x", "DTSTART:20270305T080000Z", "SUMMARY:Early"]);
		await runPulls();
		const events = await api().listEvents({
			userId: "u-ana",
			calendarIds: [workId],
			...RANGE,
		});
		const titles = events.map((event) => event.title);
		expect(titles).toContain("Zero at the start");
		expect(titles).not.toContain("Before");
		expect(titles).not.toContain("Ends at the start");
		expect(titles).not.toContain("After the end");
		const ties = titles.filter((title) => title.startsWith("Tie "));
		expect(ties).toEqual(
			["Tie A", "Tie B"].sort((a, b) =>
				events
					.find((event) => event.title === a)!
					.id.localeCompare(events.find((event) => event.title === b)!.id),
			),
		);
		// Ordered by start: the earlier event first, the ties together after it.
		const starts = events.map((event) => event.startsAt);
		expect([...starts].sort()).toEqual(starts);
	});

	it("answers the events action with the signed-in user's pulled calendars, next days first", async () => {
		const workId = await calendarNamed("Work");
		const soon = Temporal.Now.instant().add({ hours: 24 });
		anaServer.externalWrite(
			"/dav/calendars/ana/work/soon.ics",
			ics(["UID:soon@x", `DTSTART:${icsTime(soon)}`, "SUMMARY:Tomorrow"]),
		);
		await runPulls();
		const items = await act<{ title: string; calendar: { id: string } }[]>(
			"events",
			{ days: 30 },
		);
		expect(items.map((item) => item.title)).toContain("Tomorrow");
		expect(items.every((item) => item.calendar.id === workId)).toBe(true);
	});

	it("queues a pull of each pulled calendar when the user asks to sync now", async () => {
		const workId = await calendarNamed("Work");
		const before = host.enqueued.length;
		await api().syncNow("u-ana");
		const queued = host.enqueued
			.slice(before)
			.filter((job) => job.name === `${CAL}/pull`);
		expect(
			queued.map((job) => (job.payload as { calendarId: string }).calendarId),
		).toContain(workId);
	});

	it("skips a calendar without pull when the user asks to sync now", async () => {
		const workId = await calendarNamed("Work");
		await act("setCalendar", { calendarId: workId, pull: false });
		const before = host.enqueued.length;
		await api().syncNow("u-ana");
		const queued = host.enqueued
			.slice(before)
			.filter((job) => job.name === `${CAL}/pull`);
		expect(
			queued.map((job) => (job.payload as { calendarId: string }).calendarId),
		).not.toContain(workId);
		await act("setCalendar", { calendarId: workId, pull: true });
	});

	it("answers nothing for an empty list of calendars", async () => {
		expect(
			await api().listEvents({ userId: "u-ana", calendarIds: [], ...RANGE }),
		).toEqual([]);
	});

	it("recovers from a sync token the server refuses by a full pull", async () => {
		const workId = await calendarNamed("Work");
		await host
			.db(CAL)
			.update(calendarTable)
			.set({ syncToken: "sync-99999" })
			.where(eq(calendarTable.id, workId));
		anaServer.externalWrite(
			"/dav/calendars/ana/work/retry.ics",
			ics(["UID:retry@x", "DTSTART:20270410T100000Z", "SUMMARY:Retry"]),
		);
		await runPulls();
		const [row] = await host
			.db(CAL)
			.select()
			.from(calendarTable)
			.where(eq(calendarTable.id, workId));
		expect(row?.syncToken).toMatch(/^sync-\d+$/);
		expect(row?.syncToken).not.toBe("sync-99999");
		const titles = (
			await api().listEvents({
				userId: "u-ana",
				calendarIds: [workId],
				...RANGE,
			})
		).map((event) => event.title);
		expect(titles).toContain("Retry");
	});

	it("reads a shared calendar with no user named, and refuses it nobody can see", async () => {
		const shared = await startFakeCaldav({
			username: "office",
			password: "pw-office",
			calendars: [{ name: "office", displayName: "Office" }],
		});
		try {
			await act(
				"saveSharedAccount",
				{
					label: "Office",
					provider: CALDAV,
					fields: {
						serverUrl: shared.url,
						username: "office",
						password: "pw-office",
					},
				},
				BEN,
			);
			const officeId = await calendarNamed("Office");
			await act("setCalendar", { calendarId: officeId, pull: true }, BEN);
			shared.externalWrite(
				"/dav/calendars/office/office/review.ics",
				ics(["UID:review@x", "DTSTART:20270410T100000Z", "SUMMARY:Review"]),
			);
			await runPulls();
			const events = await api().listEvents({
				calendarIds: [officeId],
				...RANGE,
			});
			expect(events.map((event) => event.title)).toEqual(["Review"]);
			expect(events[0]?.calendar.scope).toBe("shared");
			// Its next pull is still queued: with the pull off, that job ends the chain without calling the closed server.
			await act("setCalendar", { calendarId: officeId, pull: false }, BEN);
		} finally {
			await shared.close();
		}
	});
});

describe("the chain and the flags of app-owned events", () => {
	const linkRow = (
		sourceKey: string,
		id: string,
		calendarId: string,
		href: string,
		fields: Partial<typeof link.$inferInsert>,
	) => ({
		id,
		sourceKey,
		calendarId,
		uid: id,
		href: new URL(href, anaServer.url).toString(),
		etag: null,
		lastPushedHash: "h",
		state: "synced",
		createdAt: "2027-01-01T00:00:00Z",
		updatedAt: "2027-01-01T00:00:00Z",
		...fields,
	});
	const sourceRow = (sourceKey: string) => ({
		sourceKey,
		pluginId: "example:meetings",
		kind: "meeting",
		payload: {},
		audience: {},
		context: null,
		payloadHash: "h",
		removed: false,
		updatedAt: "2027-01-01T00:00:00Z",
	});

	it("ends the chain for a calendar that is gone", async () => {
		const before = host.enqueued.length;
		await host.runJob(CAL, "pull", { calendarId: "missing" });
		expect(pullsSince(before)).toBe(0);
	});

	it("ends the chain for a calendar that is no longer pulled", async () => {
		const workId = await calendarNamed("Work");
		await act("setCalendar", { calendarId: workId, pull: false });
		const before = host.enqueued.length;
		await host.runJob(CAL, "pull", { calendarId: workId });
		expect(pullsSince(before)).toBe(0);
		await act("setCalendar", { calendarId: workId, pull: true });
	});

	it("leaves a cancelled link alone when its object changes", async () => {
		const workId = await calendarNamed("Work");
		const href = "/dav/calendars/ana/work/cancelled.ics";
		anaServer.externalWrite(
			href,
			ics(["UID:cancelled@x", "DTSTART:20270601T100000Z", "SUMMARY:Old"]),
		);
		await runPulls();
		await host
			.db(CAL)
			.insert(sourceEvent)
			.values(sourceRow("example:meetings/meeting:c-1"));
		await host
			.db(CAL)
			.insert(link)
			.values(
				linkRow(
					"example:meetings/meeting:c-1",
					"link-cancelled",
					workId,
					href,
					{
						etag: anaServer.objects.get(href)!.etag,
						state: "cancelled",
					},
				),
			);
		anaServer.externalWrite(
			href,
			ics(["UID:cancelled@x", "DTSTART:20270601T100000Z", "SUMMARY:New"]),
		);
		await runPulls();
		const [after] = await host
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.id, "link-cancelled"));
		expect(after?.state).toBe("cancelled");
	});

	it("compares the content of an app-owned event whose link has no ETag", async () => {
		const workId = await calendarNamed("Work");
		const same = "/dav/calendars/ana/work/no-etag-same.ics";
		const changed = "/dav/calendars/ana/work/no-etag-changed.ics";
		const before = ics([
			"UID:same@x",
			"DTSTART:20270602T100000Z",
			"SUMMARY:Before",
		]);
		const after = ics([
			"UID:same@x",
			"DTSTART:20270602T100000Z",
			"SUMMARY:After",
		]);
		anaServer.externalWrite(same, before);
		anaServer.externalWrite(changed, before);
		await runPulls();
		await host
			.db(CAL)
			.insert(sourceEvent)
			.values(sourceRow("example:meetings/meeting:n-1"));
		await host
			.db(CAL)
			.insert(sourceEvent)
			.values(sourceRow("example:meetings/meeting:n-2"));
		await host
			.db(CAL)
			.insert(link)
			.values([
				linkRow("example:meetings/meeting:n-1", "link-same", workId, same, {
					lastPushedHash: hashOf(after),
				}),
				linkRow(
					"example:meetings/meeting:n-2",
					"link-changed",
					workId,
					changed,
					{
						lastPushedHash: hashOf(before),
					},
				),
			]);
		anaServer.externalWrite(same, after);
		anaServer.externalWrite(changed, after);
		await runPulls();
		const states = await host
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.calendarId, workId));
		const byId = new Map(states.map((row) => [row.id, row.state]));
		expect(byId.get("link-same")).toBe("synced");
		expect(byId.get("link-changed")).toBe("externally_modified");
	});
});
