import type { PluginId } from "@tingbok/plugin-sdk";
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
import { nobody } from "../../../../tests/helpers/invited-people.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { calendarsFor } from "./accounts.ts";
import { caldavProvider } from "./caldav.ts";
import { CALDAV, type ProviderEnv } from "./providers.ts";
import { calendar as calendarTable, link, task } from "./schema.ts";
import { runPush } from "./push.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

/** A message reference of the test: called, it gives its text (as a compiled `m.key` does). */
const message = (text: string) =>
	Object.assign(() => text, { key: text, parts: () => [text] }) as never;

const CAL = "builtin:calendar" as PluginId;

/** What a push needs to reach the server as Ana, whatever password is stored. */
const anaAccess = (
	request: Parameters<typeof caldavProvider>[0] = (url, init) =>
		fetch(url, init),
): ProviderEnv => ({
	providerOf: () => caldavProvider(request),
	seal: (plaintext) => plaintext,
	open: () => "pw-ana",
	asSystem: (run) => run(),
});
const CONSUMER = "example:meetings" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const KIND = "example:meetings/meeting";
const database = await useTestDatabase();

let host: TestHost;
let anaServer: FakeCaldav;
let benServer: FakeCaldav;
let officeServer: FakeCaldav;
let smallServer: FakeCaldav;
let processed = 0;

beforeAll(async () => {
	anaServer = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [
			{ name: "work", displayName: "Work" },
			{ name: "family", displayName: "Family" },
		],
	});
	benServer = await startFakeCaldav({
		username: "ben",
		password: "pw-ben",
		calendars: [{ name: "home", displayName: "Home" }],
	});
	officeServer = await startFakeCaldav({
		username: "office",
		password: "pw-office",
		calendars: [{ name: "office", displayName: "Office" }],
	});
	smallServer = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "small", displayName: "Small", ctag: false }],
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
		userGroups: { "u-ben": ["staff"] },
		permits: (actor, permission) =>
			!(actor.id === "u-ana" && permission === "builtin:calendar.manage"),
	});
});

afterAll(async () => {
	await host?.close();
	await anaServer?.close();
	await benServer?.close();
	await officeServer?.close();
	await smallServer?.close();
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

/** Reconciled jobs already run by `runReconciliation`. */
let reconciled = 0;

/** Runs the queued reconciliation batches, which queue the tasks; the pushes stay queued for the test to run. */
async function runReconciliation(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (reconciled >= host.enqueued.length) return;
		const job = host.enqueued[reconciled]!;
		reconciled += 1;
		if (job.name === `${CAL}/reconcile`)
			await host.runJob(CAL, "reconcile", job.payload);
	}
}

async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (processed >= host.enqueued.length) return;
		while (processed < host.enqueued.length) {
			const job = host.enqueued[processed]!;
			processed += 1;
			// A pull queues the next pull on its own (a periodic chain), so the drain leaves pulls to the tests
			// that run them (calendar.pull.integration.test.ts); otherwise the drain would never end.
			if (job.name === `${CAL}/pull`) continue;
			await host.runJob(CAL, job.name.slice(`${CAL}/`.length), job.payload);
		}
	}
}

function objectsIn(server: FakeCaldav, calendarName: string): string[] {
	const prefix = new URL(server.calendarUrl(calendarName)).pathname;
	return [...server.objects.values()]
		.map((object) => object.data)
		.filter((_, index) =>
			[...server.objects.keys()][index]!.startsWith(prefix),
		);
}

const MEETING = (
	n: number,
	audience: Record<string, unknown>,
	title = `Meeting ${n}`,
) => ({
	sourceKey: `${CONSUMER}/meeting:${n}`,
	title,
	start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
	end: Temporal.PlainDateTime.from("2026-12-12T19:30:00"),
	audience,
});

describe("accounts at their edges", () => {
	it("has no calendars for a user without accounts", async () => {
		expect(await calendarsFor(host.db(CAL), "u-ana")).toEqual([]);
	});

	it("refuses a missing account and a new one without a password", async () => {
		await expect(
			act("saveAccount", {
				id: "no-such-account",
				label: "Home",
				provider: CALDAV,
				fields: {
					serverUrl: anaServer.url,
					username: "ana",
					password: "pw-ana",
				},
			}),
		).rejects.toThrow("error_account_not_found");
		await expect(
			act("saveAccount", {
				label: "Home",
				provider: CALDAV,
				fields: {
					serverUrl: anaServer.url,
					username: "ana",
					password: "",
				},
			}),
		).rejects.toThrow("error_fields_required");
	});

	it("tests a saved account without a password field, and sets only the flags given", async () => {
		const view = await act<{
			id: string;
			calendars: { id: string; displayName: string; push: boolean }[];
		}>("saveAccount", {
			label: "Home",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "pw-ana",
			},
		});
		const tested = await act<{ calendars: unknown[] }>("testAccount", {
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
			},
			id: view.id,
		});
		expect(tested.calendars).toHaveLength(2);
		const family = view.calendars.find(
			(item) => item.displayName === "Family",
		)!;
		const work = view.calendars.find((item) => item.displayName === "Work")!;
		await act("setCalendar", { calendarId: family.id, pull: true });
		const after = await act<{ id: string; pull: boolean; push: boolean }[]>(
			"calendars",
			{},
		);
		expect(after.find((item) => item.id === family.id)).toMatchObject({
			pull: true,
			push: false,
		});
		await act("setCalendar", {
			calendarId: work.id,
			isDefault: true,
			push: true,
		});
	});

	it("deletes one of the user's accounts, and refuses one that is not there", async () => {
		const temp = await act<{ id: string }>(
			"saveAccount",
			{
				label: "Temp",
				provider: CALDAV,
				fields: {
					serverUrl: benServer.url,
					username: "ben",
					password: "pw-ben",
				},
			},
			BEN,
		);
		expect(await act("deleteAccount", { id: temp.id }, BEN)).toEqual({});
		expect(
			(await act<{ id: string }[]>("accounts", {}, BEN)).map((item) => item.id),
		).not.toContain(temp.id);
		await expect(
			act("deleteAccount", { id: "no-such-account" }, BEN),
		).rejects.toThrow("error_account_not_found");
	});

	it("adds and removes a shared account", async () => {
		const view = await act<{ id: string }>(
			"saveSharedAccount",
			{
				label: "Temp shared",
				provider: CALDAV,
				fields: {
					serverUrl: officeServer.url,
					username: "office",
					password: "pw-office",
				},
			},
			SYSTEM,
		);
		expect(await act("deleteSharedAccount", { id: view.id }, SYSTEM)).toEqual(
			{},
		);
		await expect(
			act("deleteSharedAccount", { id: view.id }, SYSTEM),
		).rejects.toThrow("error_account_not_found");
		await act(
			"saveSharedAccount",
			{
				label: "Office",
				provider: CALDAV,
				fields: {
					serverUrl: officeServer.url,
					username: "office",
					password: "pw-office",
				},
			},
			SYSTEM,
		);
	});

	it("lists accounts by label, and drops the calendars a server no longer has", async () => {
		const alpha = await act<{ id: string }>("saveAccount", {
			label: "Alpha",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "pw-ana",
			},
		});
		const labels = (await act<{ label: string }[]>("accounts", {})).map(
			(item) => item.label,
		);
		expect(labels).toEqual(["Alpha", "Home"]);
		// Saved again against another server: the two calendars it had are not there any more.
		const again = await act<{ calendars: { displayName: string }[] }>(
			"saveAccount",
			{
				id: alpha.id,
				label: "Alpha",
				provider: CALDAV,
				fields: {
					serverUrl: smallServer.url,
					username: "ana",
					password: "pw-ana",
				},
			},
		);
		expect(again.calendars.map((item) => item.displayName)).toEqual(["Small"]);
		const left = await host
			.db(CAL)
			.select()
			.from(calendarTable)
			.where(eq(calendarTable.accountId, alpha.id));
		expect(left).toHaveLength(1);
		await act("deleteAccount", { id: alpha.id });
	});
});

describe("calendars and settings at their edges", () => {
	it("writes an event for a shared calendar to nothing while none is set", async () => {
		api().registerSourceKind({
			id: "meeting",
			label: message("Meeting"),
			defaultEnabled: true,
		});
		expect(await act("settings", {}, SYSTEM)).toEqual({ removeMode: "delete" });
		await api().upsertEvent(MEETING(59, { sharedCalendar: true }, "Unset"));
		await runQueued();
		expect(objectsIn(officeServer, "office")).toHaveLength(0);
	});

	it("keeps the Ben's default calendar on exports, and answers none for a user without one", async () => {
		await act(
			"saveAccount",
			{
				label: "Home",
				provider: CALDAV,
				fields: {
					serverUrl: benServer.url,
					username: "ben",
					password: "pw-ben",
				},
			},
			BEN,
		);
		const [home] = (
			await act<{ id: string; calendars: { id: string }[] }[]>(
				"accounts",
				{},
				BEN,
			)
		).flatMap((item) => item.calendars);
		await act(
			"setCalendar",
			{ calendarId: home!.id, isDefault: true, push: true },
			BEN,
		);
		const exports = api();
		// Ben reads his own calendar and the shared one.
		expect(await exports.listCalendars("u-ben")).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ displayName: "Home", scope: "user" }),
				expect.objectContaining({ displayName: "Office", scope: "shared" }),
			]),
		);
		// The shared calendar may not be pushed to yet, so only Ben's own is writable.
		expect(
			await exports.listCalendars("u-ben", { writable: true }),
		).toHaveLength(1);
		expect(await exports.getDefaultCalendar("u-ben")).toMatchObject({
			displayName: "Home",
			scope: "user",
			isDefault: true,
		});
		expect(await exports.getDefaultCalendar("u-nobody")).toBeUndefined();
	});

	it("removes events as cancelled when the settings say so, and a meeting type names its shared calendar", async () => {
		const [office] = await act<{ calendars: { id: string }[] }[]>(
			"sharedAccounts",
			{},
			SYSTEM,
		);
		const officeCalendar = office!.calendars[0]!.id;
		// A shared calendar receives a type's events only while it may be pushed to.
		await act("setCalendar", { calendarId: officeCalendar, push: true }, BEN);
		await act("saveSettings", { removeMode: "cancel" }, SYSTEM);
		expect(await act("settings", {}, SYSTEM)).toEqual({ removeMode: "cancel" });
		await host
			.settingsOf(CAL)!
			.type("type-edges")
			.set(
				{ sharedCalendarId: officeCalendar },
				{ actor: { kind: "plugin", id: CAL } },
			);
		expect(await host.settingsOf(CAL)!.type("type-edges").get()).toEqual({
			sharedCalendarId: officeCalendar,
		});
		await act("saveSettings", { removeMode: "delete" }, SYSTEM);
	});

	it("saves the flags of a shared calendar only for a manager", async () => {
		const [shared] = await act<{ calendars: { id: string }[] }[]>(
			"sharedAccounts",
			{},
			SYSTEM,
		);
		const officeCalendar = shared!.calendars[0]!.id;
		await expect(
			act("setCalendar", { calendarId: officeCalendar, push: true }, ANA),
		).rejects.toThrow("error_calendar_not_found");
		await act("setCalendar", { calendarId: officeCalendar, push: true }, BEN);
	});

	it("keeps a kind's chosen calendar for the user", async () => {
		api().registerSourceKind({
			id: "meeting",
			label: message("Meeting"),
			defaultEnabled: true,
		});
		const work = (
			await act<{ id: string; displayName: string }[]>("calendars", {})
		).find((item) => item.displayName === "Work")!;
		await act("saveSourceKind", {
			key: KIND,
			enabled: true,
			calendarId: work.id,
		});
		const kinds = await act<{ key: string; calendarId?: string }[]>(
			"sourceKinds",
			{},
		);
		expect(kinds.find((item) => item.key === KIND)?.calendarId).toBe(work.id);
	});

	it("reports a group change that changed nothing without queuing work", async () => {
		const queued = host.enqueued.length;
		await host.hooks.run("group.changed", { added: [], removed: [] }, {
			tx: host.db(CAL) as never,
		} as never);
		expect(host.enqueued.length).toBe(queued);
	});
});

describe("events at their edges", () => {
	it("registers the kind and refuses dates that do not agree", async () => {
		api().registerSourceKind({
			id: "meeting",
			label: message("Meeting"),
			defaultEnabled: true,
		});
		await expect(
			api().upsertEvent({
				sourceKey: `${CONSUMER}/meeting:50`,
				title: "Mixed",
				start: Temporal.PlainDate.from("2026-12-12"),
				end: Temporal.PlainDateTime.from("2026-12-12T10:00:00"),
				audience: { users: ["u-ana"] },
			}),
		).rejects.toThrow(RangeError);
		await expect(
			api().upsertEvent({
				...MEETING(51, { users: ["u-ana"] }),
				end: Temporal.PlainDateTime.from("2026-12-12T17:00:00"),
			}),
		).rejects.toThrow("ends before it starts");
	});

	it("treats the removal of an unknown event as nothing to do, and refuses a key of another form", async () => {
		await expect(
			api().removeEvent(`${CONSUMER}/meeting:never-written`),
		).resolves.toBeUndefined();
		await expect(api().removeEvent("not-a-source-key")).rejects.toThrow(
			RangeError,
		);
	});

	it("reaches everyone, through an audience of every user", async () => {
		await api().upsertEvent(MEETING(60, { everyone: true }, "Everyone"));
		await runQueued();
		expect(
			objectsIn(anaServer, "work").some((data) => data.includes("Everyone")),
		).toBe(true);
		expect(
			objectsIn(benServer, "home").some((data) => data.includes("Everyone")),
		).toBe(true);
	});

	it("writes to the shared calendar while it is set and may be pushed to, and not once it may not", async () => {
		const [shared] = await act<{ calendars: { id: string }[] }[]>(
			"sharedAccounts",
			{},
			SYSTEM,
		);
		await act("saveSettings", { removeMode: "cancel" }, SYSTEM);
		await host
			.settingsOf(CAL)!
			.type("type-edges")
			.set(
				{ sharedCalendarId: shared!.calendars[0]!.id },
				{ actor: { kind: "plugin", id: CAL } },
			);
		await api().upsertEvent(MEETING(61, { sharedCalendar: true }, "Shared"), {
			typeId: "type-edges",
		});
		await runQueued();
		expect(
			objectsIn(officeServer, "office").some((data) => data.includes("Shared")),
		).toBe(true);
		await act(
			"setCalendar",
			{ calendarId: shared!.calendars[0]!.id, push: false },
			BEN,
		);
		await api().upsertEvent(MEETING(62, { sharedCalendar: true }, "Unpushed"), {
			typeId: "type-edges",
		});
		await runQueued();
		expect(
			objectsIn(officeServer, "office").some((data) =>
				data.includes("Unpushed"),
			),
		).toBe(false);
	});

	it("cancels an event instead of deleting it when the setting says so, once", async () => {
		const [shared] = await act<{ calendars: { id: string }[] }[]>(
			"sharedAccounts",
			{},
			SYSTEM,
		);
		const officeId = shared!.calendars[0]!.id;
		await act("setCalendar", { calendarId: officeId, push: true }, BEN);
		await host
			.settingsOf(CAL)!
			.type("type-edges")
			.set(
				{ sharedCalendarId: officeId },
				{ actor: { kind: "plugin", id: CAL } },
			);
		await api().upsertEvent(
			MEETING(63, { sharedCalendar: true }, "Cancelled"),
			{ typeId: "type-edges" },
		);
		await runQueued();
		await api().removeEvent(`${CONSUMER}/meeting:63`);
		await runQueued();
		const cancelled = objectsIn(officeServer, "office").filter((data) =>
			data.includes("Cancelled"),
		);
		expect(cancelled).toHaveLength(1);
		expect(cancelled[0]).toContain("STATUS:CANCELLED");
		await api().removeEvent(`${CONSUMER}/meeting:63`);
		await runQueued();
		expect(
			objectsIn(officeServer, "office").filter((data) =>
				data.includes("Cancelled"),
			),
		).toHaveLength(1);
	});

	it("removes an event that was never pushed, without writing anything", async () => {
		await api().upsertEvent(
			MEETING(64, { users: ["u-ana"] }, "Unpushed then removed"),
		);
		await api().removeEvent(`${CONSUMER}/meeting:64`);
		await runQueued();
		expect(
			objectsIn(anaServer, "work").some((data) =>
				data.includes("Unpushed then removed"),
			),
		).toBe(false);
	});

	it("creates an all-day event with an end, a location and a description, and a timed one without an end", async () => {
		const calendars = await act<{ id: string; displayName: string }[]>(
			"calendars",
			{},
		);
		const work = calendars.find((item) => item.displayName === "Work")!;
		const { href } = await act<{ href: string }>("createEvent", {
			calendarId: work.id,
			title: "Trip",
			start: "2026-12-20",
			end: "2026-12-21",
			allDay: true,
			location: "Hall",
			description: "Bring food",
		});
		expect(href).toContain(".ics");
		const timed = await act<{ href: string }>("createEvent", {
			calendarId: work.id,
			title: "Quick",
			start: "2026-12-22T09:00:00",
			allDay: false,
		});
		expect(timed.href).toContain(".ics");
		const written = objectsIn(anaServer, "work");
		const trip = written.find((data) => data.includes("SUMMARY:Trip"))!;
		expect(trip).toContain("LOCATION:Hall");
		expect(trip).toContain("DESCRIPTION:Bring food");
		expect(trip).toContain("DTSTART;VALUE=DATE:20261220");
		expect(written.some((data) => data.includes("SUMMARY:Quick"))).toBe(true);
	});

	it("refuses to create an event in a calendar the user may not write to", async () => {
		const family = (
			await act<{ id: string; displayName: string }[]>("calendars", {})
		).find((item) => item.displayName === "Family")!;
		await expect(
			act("createEvent", {
				calendarId: family.id,
				title: "Nope",
				start: "2026-12-23T09:00:00",
				allDay: false,
			}),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("refuses to invite a group while the people directory is off", async () => {
		const [own] = await act<{ id: string }[]>("calendars", {});
		await expect(
			act("createEvent", {
				calendarId: own!.id,
				title: "Nobody",
				start: "2026-12-23T09:00:00",
				allDay: false,
				groups: ["G-1"],
			}),
		).rejects.toThrow("error_attendee_unknown");
	});

	it("writes an event that a lost link was keeping, as a new object", async () => {
		await api().upsertEvent(MEETING(72, { users: ["u-ana"] }, "Lost link"));
		// A crash between removing a link and its object's row leaves a task without its link.
		await host
			.db(CAL)
			.delete(link)
			.where(eq(link.sourceKey, `${CONSUMER}/meeting:72`));
		await runQueued();
		expect(
			objectsIn(anaServer, "work").some((data) => data.includes("Lost link")),
		).toBe(true);
		expect(
			await host
				.db(CAL)
				.select()
				.from(link)
				.where(eq(link.sourceKey, `${CONSUMER}/meeting:72`)),
		).toHaveLength(1);
	});

	it("flags an event whose calendar copy was changed, until the next write", async () => {
		const key = `${CONSUMER}/meeting:73`;
		await api().upsertEvent(MEETING(73, { users: ["u-ana"] }, "Flagged"));
		await runQueued();
		const path = [...anaServer.objects.entries()].find(([, object]) =>
			object.data.includes("Flagged"),
		)![0];
		// Someone edits the entry in a calendar app: the app's next write has a stale ETag.
		anaServer.externalWrite(path, anaServer.objects.get(path)!.data);
		await api().upsertEvent(MEETING(73, { users: ["u-ana"] }, "Flagged again"));
		await runQueued();
		expect(
			await api().flaggedSourceKeys([key, `${CONSUMER}/meeting:999`]),
		).toEqual([key]);
		expect(await api().flaggedSourceKeys([])).toEqual([]);
		// The next write that finds the copy unchanged clears the flag.
		await api().upsertEvent(
			MEETING(73, { users: ["u-ana"] }, "Flagged a third time"),
		);
		await runQueued();
		expect(await api().flaggedSourceKeys([key])).toEqual([]);
	});

	it("removes a lost link without writing, and finishes its task", async () => {
		await api().upsertEvent(
			MEETING(73, { users: ["u-ana"] }, "Lost and removed"),
		);
		await api().removeEvent(`${CONSUMER}/meeting:73`);
		await host
			.db(CAL)
			.delete(link)
			.where(eq(link.sourceKey, `${CONSUMER}/meeting:73`));
		await runQueued();
		expect(
			objectsIn(anaServer, "work").some((data) =>
				data.includes("Lost and removed"),
			),
		).toBe(false);
		expect(
			await host
				.db(CAL)
				.select()
				.from(task)
				.where(eq(task.sourceKey, `${CONSUMER}/meeting:73`)),
		).toHaveLength(0);
	});

	it("finishes a pending push whose account was deleted, without writing", async () => {
		const [ben] = await act<{ id: string }[]>("accounts", {}, BEN);
		await api().upsertEvent(MEETING(74, { users: ["u-ben"] }, "Orphaned"));
		await act("deleteAccount", { id: ben!.id }, BEN);
		await runQueued();
		expect(
			objectsIn(benServer, "home").some((data) => data.includes("Orphaned")),
		).toBe(false);
	});

	it("leaves an event cancelled when its kind is switched off again", async () => {
		await api().upsertEvent(MEETING(80, { users: ["u-ana"] }, "Kind off"));
		await runQueued();
		await act("saveSourceKind", { key: KIND, enabled: false });
		await runQueued();
		await act("saveSourceKind", { key: KIND, enabled: false });
		await runQueued();
		const copies = objectsIn(anaServer, "work").filter((data) =>
			data.includes("SUMMARY:Kind off"),
		);
		expect(copies).toHaveLength(1);
		expect(copies[0]).toContain("STATUS:CANCELLED");
	});

	it("finishes a removal that finds its event already cancelled, without writing again", async () => {
		const sourceKey = `${CONSUMER}/meeting:80`;
		const [cancelled] = await host
			.db(CAL)
			.select()
			.from(link)
			.where(eq(link.sourceKey, sourceKey));
		expect(cancelled?.state).toBe("cancelled");
		const stamp = Temporal.Now.instant().toString();
		await host.db(CAL).insert(task).values({
			id: "task-already-cancelled",
			sourceKey,
			calendarId: cancelled!.calendarId,
			kind: "delete",
			version: 7,
			attempts: 0,
			createdAt: stamp,
			updatedAt: stamp,
		});
		const puts = () =>
			anaServer.requests.filter((request) => request.method === "PUT").length;
		const before = puts();
		await runPush(
			host.db(CAL),
			{
				now: () => Temporal.Now.instant(),
				baseUrl: "http://localhost",
				removeMode: async () => "cancel",
				people: nobody,
				zoneOf: async () => "UTC",
				...anaAccess(),
			},
			{ sourceKey, calendarId: cancelled!.calendarId, version: 7 },
		);
		expect(puts()).toBe(before);
		expect(
			await host
				.db(CAL)
				.select()
				.from(task)
				.where(eq(task.sourceKey, sourceKey)),
		).toHaveLength(0);
	});

	it("writes the optional fields of an event, and an event without an end time", async () => {
		await act("saveSourceKind", { key: KIND, enabled: true });
		await api().upsertEvent({
			sourceKey: `${CONSUMER}/meeting:90`,
			title: "Full",
			start: Temporal.PlainDateTime.from("2026-12-14T10:00:00"),
			end: Temporal.PlainDateTime.from("2026-12-14T11:00:00"),
			description: "Agenda",
			location: "Room 1",
			url: "https://example.org/meeting",
			audience: { users: ["u-ana"] },
		});
		await api().upsertEvent({
			sourceKey: `${CONSUMER}/meeting:91`,
			title: "Open end",
			start: Temporal.PlainDateTime.from("2026-12-14T12:00:00"),
			audience: { users: ["u-ana"] },
		});
		await runQueued();
		const full = objectsIn(anaServer, "work").find((data) =>
			data.includes("SUMMARY:Full"),
		)!;
		expect(full).toContain("DESCRIPTION:Agenda");
		expect(full).toContain("LOCATION:Room 1");
		expect(full).toMatch(/URL[^\r\n]*example\.org/);
		expect(
			objectsIn(anaServer, "work").some((data) =>
				data.includes("SUMMARY:Open end"),
			),
		).toBe(true);
	});

	it("does not write an event again when nothing about it changed", async () => {
		await act("saveSourceKind", { key: KIND, enabled: true });
		await runQueued();
		const puts = () =>
			anaServer.requests.filter((request) => request.method === "PUT").length;
		const before = puts();
		// The kind is already on: its resync queues the events again, but nothing about them changed.
		await act("saveSourceKind", { key: KIND, enabled: true });
		await runQueued();
		expect(puts()).toBe(before);
	});

	/** A push of the task's current version, over the real fake server (the account of Ana). */
	async function pushCurrent(sourceKey: string): Promise<void> {
		const [current] = await host
			.db(CAL)
			.select()
			.from(task)
			.where(eq(task.sourceKey, sourceKey));
		await runPush(
			host.db(CAL),
			{
				now: () => Temporal.Now.instant(),
				baseUrl: "http://localhost",
				removeMode: async () => "delete",
				people: nobody,
				zoneOf: async () => "UTC",
				...anaAccess(),
			},
			{
				sourceKey,
				calendarId: current!.calendarId,
				version: current!.version,
			},
		);
	}

	it("writes the event and its link again when the link was removed before its push", async () => {
		const sourceKey = `${CONSUMER}/meeting:95`;
		await api().upsertEvent({
			sourceKey,
			title: "Link gone",
			start: Temporal.PlainDateTime.from("2026-12-15T10:00:00"),
			audience: { users: ["u-ana"] },
		});
		await runReconciliation();
		await host.db(CAL).delete(link).where(eq(link.sourceKey, sourceKey));
		await pushCurrent(sourceKey);
		expect(
			objectsIn(anaServer, "work").some((data) =>
				data.includes("SUMMARY:Link gone"),
			),
		).toBe(true);
		expect(
			await host
				.db(CAL)
				.select()
				.from(link)
				.where(eq(link.sourceKey, sourceKey)),
		).toHaveLength(1);
	});

	it("leaves the server alone when a removed event never reached a calendar", async () => {
		const sourceKey = `${CONSUMER}/meeting:96`;
		await api().upsertEvent({
			sourceKey,
			title: "Never pushed",
			start: Temporal.PlainDateTime.from("2026-12-15T11:00:00"),
			audience: { users: ["u-ana"] },
		});
		await runReconciliation();
		// The push never ran, so the link has no href: removing the event has nothing on the server to remove.
		await api().removeEvent(sourceKey);
		await runReconciliation();
		const before = anaServer.requests.length;
		await pushCurrent(sourceKey);
		expect(anaServer.requests.length).toBe(before);
	});

	it("leaves the server alone when a removed event's link is already gone", async () => {
		const sourceKey = `${CONSUMER}/meeting:97`;
		await api().upsertEvent({
			sourceKey,
			title: "Link and removal",
			start: Temporal.PlainDateTime.from("2026-12-15T12:00:00"),
			audience: { users: ["u-ana"] },
		});
		await runReconciliation();
		await api().removeEvent(sourceKey);
		await runReconciliation();
		await host.db(CAL).delete(link).where(eq(link.sourceKey, sourceKey));
		const before = anaServer.requests.length;
		await pushCurrent(sourceKey);
		expect(anaServer.requests.length).toBe(before);
	});

	it("keeps the failure of a push as its text when the failure is not an error", async () => {
		const sourceKey = `${CONSUMER}/meeting:90`;
		// A changed event queues a write of its calendar; the connection then fails with a text.
		await api().upsertEvent({
			sourceKey,
			title: "Full, changed",
			start: Temporal.PlainDateTime.from("2026-12-14T10:00:00"),
			end: Temporal.PlainDateTime.from("2026-12-14T11:00:00"),
			audience: { users: ["u-ana"] },
		});
		await runReconciliation();
		const [queued] = await host
			.db(CAL)
			.select()
			.from(task)
			.where(eq(task.sourceKey, sourceKey));
		await expect(
			runPush(
				host.db(CAL),
				{
					now: () => Temporal.Now.instant(),
					baseUrl: "http://localhost",
					removeMode: async () => "delete",
					people: nobody,
					zoneOf: async () => "UTC",
					...anaAccess(async () => {
						throw "offline";
					}),
				},
				{ sourceKey, calendarId: queued!.calendarId, version: queued!.version },
			),
		).rejects.toBe("offline");
		const [failed] = await host
			.db(CAL)
			.select()
			.from(task)
			.where(eq(task.id, queued!.id));
		expect(failed).toMatchObject({ attempts: 1, lastError: "offline" });
	});
});
