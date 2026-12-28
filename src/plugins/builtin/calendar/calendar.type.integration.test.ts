/*
 * The shared calendar of a meeting type: the actions behind its section of the type form, how an event finds the
 * type (its own, or that of its protocol), and the upcoming events that move when the choice changes.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type FakeCaldav,
	startFakeCaldav,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import type { CalendarExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const CONSUMER = "example:meetings" as PluginId;
const BOARD = "type-board";
const PROTOCOL = "protocol-board";
const MANAGER = { kind: "user", id: "u-manager" } as const;
const COMING = "2999-01-01";
const OVER = "2000-01-01";

const database = await useTestDatabase();
let host: TestHost;
let server: FakeCaldav;
let api: CalendarExports;
let office = "";
let team = "";

beforeAll(async () => {
	server = await startFakeCaldav({
		username: "office",
		password: "pw-office",
		calendars: [
			{ name: "office", displayName: "Office" },
			{ name: "team", displayName: "Team" },
		],
	});
	host = await createTestHost({
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			{
				id: MANAGER.id,
				name: "Mara",
				email: "mara@example.org",
				locale: "en",
			},
		],
		protocols: [
			{
				id: PROTOCOL,
				typeId: BOARD,
				publicText: "",
				internalText: "",
			},
		],
	});
	api = host.access(CONSUMER).get(CAL) as CalendarExports;
	api.registerSourceKind({
		id: "meeting",
		label: Object.assign(() => "Meeting", {
			key: "Meeting",
			parts: () => ["Meeting"],
		}) as never,
		defaultEnabled: true,
	});
	const account = await act<{
		calendars: { id: string; displayName: string }[];
	}>("saveSharedAccount", {
		label: "Office",
		provider: CALDAV,
		fields: {
			serverUrl: server.url,
			username: "office",
			password: "pw-office",
		},
	});
	const idOf = (name: string) =>
		account.calendars.find((item) => item.displayName === name)!.id;
	office = idOf("Office");
	team = idOf("Team");
	for (const calendarId of [office, team]) {
		await act("setCalendar", { calendarId, push: true });
	}
});
afterAll(async () => {
	await host?.close();
	await server?.close();
});

async function act<T = unknown>(
	name: string,
	input: Record<string, unknown>,
): Promise<T> {
	return (await host
		.action(CAL, name)!
		.def.handler(
			input as never,
			{ db: host.db(CAL), actor: MANAGER } as never,
		)) as T;
}

/** Runs what is queued until nothing new is; a pull queues the next pull, so pulls are left out. */
let processed = 0;
async function runQueued(): Promise<void> {
	for (;;) {
		await host.deliverEvents();
		if (processed >= host.enqueued.length) return;
		const job = host.enqueued[processed++]!;
		const name = job.name.slice(`${CAL}/`.length);
		if (name !== "pull") await host.runJob(CAL, name, job.payload);
	}
}

/** Saves the choice as the form does; the host then tells the plugin that its settings changed. */
async function choose(sharedCalendarId: string): Promise<void> {
	await act("saveTypeSettings", { typeId: BOARD, sharedCalendarId });
	await changed({});
	await runQueued();
}

async function changed(change: Record<string, unknown>): Promise<void> {
	await host.hooks.core.run(
		"settings.changed",
		{
			pluginId: CAL,
			scope: "meetingType",
			scopeId: BOARD,
			changed: ["sharedCalendarId"],
			...change,
		} as never,
		{ tx: {} as never },
	);
	await host.deliverEvents();
}

const event = (
	name: string,
	day: string,
	context: { protocolId?: string; typeId?: string },
	audience: Record<string, unknown> = { sharedCalendar: true },
) =>
	api.upsertEvent(
		{
			sourceKey: `${CONSUMER}/meeting:${name}`,
			title: name,
			start: Temporal.PlainDateTime.from(`${day}T18:00:00`),
			audience,
		},
		context,
	);

/** The titles of the events in one of the server's calendars. */
function titlesIn(name: string): string[] {
	const prefix = new URL(server.calendarUrl(name)).pathname;
	return [...server.objects]
		.filter(([path]) => path.startsWith(prefix))
		.map(([, object]) => /SUMMARY:(.*)/.exec(object.data)![1]!.trim())
		.sort();
}

it("is chosen by those who manage the type, and is none at first", async () => {
	for (const name of ["typeSettings", "saveTypeSettings"]) {
		expect(host.action(CAL, name)!.def).toMatchObject({
			permission: "core:meeting-type.manage",
			meetingType: "typeId",
		});
	}
	await expect(act("typeSettings", { typeId: BOARD })).resolves.toEqual({
		sharedCalendarId: "",
	});
});

it("receives the upcoming events of the type once it is chosen, also those that name only their protocol", async () => {
	await event("by-protocol", COMING, { protocolId: PROTOCOL });
	await event("by-type", COMING, { typeId: BOARD });
	await event("over", OVER, { typeId: BOARD });
	await event("other-type", COMING, { typeId: "type-other" });
	await event("no-protocol", COMING, { protocolId: "gone" });
	await event("not-shared", COMING, { typeId: BOARD }, { users: [] });
	await runQueued();
	expect(titlesIn("office")).toEqual([]);

	await choose(office);
	await expect(act("typeSettings", { typeId: BOARD })).resolves.toEqual({
		sharedCalendarId: office,
	});
	expect(titlesIn("office")).toEqual(["by-protocol", "by-type"]);
});

it("hands the upcoming events to the next calendar, leaves past ones, and gives them back for none", async () => {
	// Written while the office calendar is the type's: the past event is there as well.
	await event(
		"over",
		OVER,
		{ typeId: BOARD },
		{ sharedCalendar: true, users: [MANAGER.id] },
	);
	await runQueued();
	expect(titlesIn("office")).toEqual(["by-protocol", "by-type", "over"]);

	await choose(team);
	expect(titlesIn("team")).toEqual(["by-protocol", "by-type"]);
	expect(titlesIn("office")).toEqual(["over"]);

	await choose("");
	expect(titlesIn("team")).toEqual([]);
	await expect(act("typeSettings", { typeId: BOARD })).resolves.toEqual({
		sharedCalendarId: "",
	});
});

it("hands on a series that began long ago while it has dates to come, and leaves one that ended", async () => {
	const series = (name: string, count: number) =>
		api.upsertEvent(
			{
				sourceKey: `${CONSUMER}/meeting:${name}`,
				title: name,
				start: Temporal.PlainDateTime.from("2020-01-06T18:00:00"),
				recurrence: { rule: `FREQ=YEARLY;COUNT=${count}` },
				audience: { sharedCalendar: true },
			},
			{ typeId: BOARD },
		);
	const seriesIn = (name: string) =>
		titlesIn(name).filter((title) => title.startsWith("series"));
	await choose(office);
	await series("series-ended", 2);
	await series("series-goes-on", 90);
	await runQueued();
	expect(seriesIn("office")).toEqual(["series-ended", "series-goes-on"]);

	await choose(team);
	expect(seriesIn("team")).toEqual(["series-goes-on"]);
	expect(seriesIn("office")).toEqual(["series-ended"]);
});

it("refuses a calendar that receives no events, but keeps one that stopped receiving them", async () => {
	await expect(
		act("saveTypeSettings", { typeId: BOARD, sharedCalendarId: "no-such" }),
	).rejects.toThrow("error_calendar_not_found");
	await choose(team);
	await act("setCalendar", { calendarId: team, push: false });
	await expect(
		act("saveTypeSettings", { typeId: BOARD, sharedCalendarId: team }),
	).resolves.toEqual({});
	await expect(
		act("saveTypeSettings", { typeId: "type-other", sharedCalendarId: team }),
	).rejects.toThrow("error_calendar_not_found");
});

it("resyncs under one key per type, and only for its own settings of a type", async () => {
	const before = host.enqueued.length;
	await changed({ pluginId: CONSUMER });
	await changed({ scope: "global", scopeId: undefined });
	expect(host.enqueued).toHaveLength(before);
	await changed({});
	expect(host.enqueued.slice(before)).toEqual([
		{
			name: `${CAL}/resync`,
			payload: { typeId: BOARD },
			key: `resync-type:${BOARD}`,
		},
	]);
});
