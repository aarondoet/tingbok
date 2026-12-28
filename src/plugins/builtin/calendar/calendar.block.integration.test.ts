import { AccessDenied, type PluginId } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";
import { CALDAV } from "./providers.ts";
import type { EventsViewData } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_calendar_", Object.keys(en)),
);

const CAL = "builtin:calendar" as PluginId;
const OTHER = "example:notes" as PluginId;
const ANA = { kind: "user", id: "u-ana" } as const;
const BEN = { kind: "user", id: "u-ben" } as const;
const SYSTEM = { kind: "system" } as const;
const CREATE = "builtin:calendar.create-event";
const MANAGE = "builtin:calendar.manage";
const database = await useTestDatabase();

/** The permission test toggles: a refusal of creating events for the system actor. */
let denyCreate = false;

let host: TestHost;
let anaServer: FakeCaldav;
let office: FakeCaldav;
let officeId = "";
let workId = "";
let seen = 0;

/** A calendar block of a protocol: its owner, its front matter and its body. */
function block(
	data: Record<string, unknown>,
	options: { body?: string; pluginId?: PluginId; lang?: string } = {},
) {
	return {
		pluginId: options.pluginId ?? CAL,
		lang: options.lang ?? "calendar",
		access: "public" as const,
		data,
		body: options.body ?? "",
	};
}

const WINDOW = { from: "2027-03-01", range: "P7D" };

const protocols: TestProtocol[] = [
	{ id: "plain", typeId: "type-block", publicText: "", internalText: "" },
	{
		id: "live",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [block({ ...WINDOW, calendars: ["type"] })],
	},
	{
		id: "limited",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [block({ ...WINDOW, calendars: ["type"], max: 1 })],
	},
	{
		id: "empty",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [block({ ...WINDOW, calendars: [] })],
	},
	{
		id: "bad",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [block({ range: "soon" })],
	},
	{
		// Filled in once the accounts exist: the private calendar is Ana's own.
		id: "private",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [],
	},
	{
		id: "capture",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [
			block({ ...WINDOW, calendars: ["type"] }),
			// Another plugin's block of the same name is never captured by this plugin.
			block({}, { pluginId: OTHER, body: "Notes" }),
		],
	},
	{
		id: "publish-live",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [block({ ...WINDOW, calendars: ["type"] })],
	},
	{
		id: "publish-private",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [],
	},
	{
		id: "draft-internal",
		typeId: "type-block",
		publicText: "",
		internalText: "",
		blocks: [
			block({ ...WINDOW, calendars: ["type"] }),
			{
				...block(
					{ ...WINDOW, calendars: ["type"] },
					{ body: "SECRET-ROOM-MARK" },
				),
				access: "internal" as const,
			},
		],
	},
	{
		id: "published",
		typeId: "type-block",
		publishedAt: "2026-12-01T10:00:00Z",
		publicText: "",
		internalText: "",
		blocks: [
			block(
				{ ...WINDOW, calendars: ["type"], captured: "2026-12-01T10:00:00Z" },
				{ body: "- 2027-03-02 Offsite (Office)" },
			),
		],
	},
];

function ics(...events: string[][]): string {
	return [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//test//EN",
		...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]),
		"END:VCALENDAR",
	].join("\r\n");
}

const OFFSITE = [
	"UID:offsite@x",
	"DTSTAMP:20261201T100000Z",
	"DTSTART;VALUE=DATE:20270302",
	"DTEND;VALUE=DATE:20270303",
	"SUMMARY:Offsite",
];

beforeAll(async () => {
	anaServer = await startFakeCaldav({
		username: "ana",
		password: "pw-ana",
		calendars: [{ name: "work", displayName: "Work" }],
	});
	office = await startFakeCaldav({
		username: "office",
		password: "pw-office",
		calendars: [{ name: "office", displayName: "Office" }],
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
			!(actor.id === "u-ana" && permission === MANAGE) &&
			!(denyCreate && permission === CREATE),
		protocols,
		protocolAccess: { edit: ["u-ben"] },
	});
	// Ana's own calendar (private) and the instance's shared office calendar, pulled and pushed.
	await act(
		"saveAccount",
		{
			label: "Ana",
			provider: CALDAV,
			fields: {
				serverUrl: anaServer.url,
				username: "ana",
				password: "pw-ana",
			},
		},
		ANA,
	);
	workId = (await calendarNamed("Work", ANA)).id;
	await act(
		"saveSharedAccount",
		{
			label: "Office",
			provider: CALDAV,
			fields: {
				serverUrl: office.url,
				username: "office",
				password: "pw-office",
			},
		},
		BEN,
	);
	const [shared] = await act<{ calendars: { id: string }[] }[]>(
		"sharedAccounts",
		{},
		SYSTEM,
	);
	officeId = shared!.calendars[0]!.id;
	await act(
		"setCalendar",
		{ calendarId: officeId, pull: true, push: true },
		BEN,
	);
	office.externalWrite(
		"/dav/calendars/office/office/offsite.ics",
		ics(OFFSITE),
	);
	await runPulls();
	await host
		.settingsOf(CAL)!
		.type("type-block")
		.set(
			{ sharedCalendarId: officeId },
			{ actor: { kind: "plugin", id: CAL } },
		);
	const privateBlocks = [block({ ...WINDOW, calendars: [workId] })];
	protocolNamed("private").blocks = privateBlocks;
	protocolNamed("publish-private").blocks = [
		block({ ...WINDOW, calendars: [workId] }),
	];
});

afterAll(async () => {
	await host?.close();
	await anaServer?.close();
	await office?.close();
});

type Actor = { kind: "user" | "system" | "token" | "anonymous"; id?: string };

function protocolNamed(id: string): TestProtocol {
	const found = protocols.find((item) => item.id === id);
	if (found === undefined) throw new Error(`no protocol ${id}`);
	return found;
}

/** The first block of a protocol, the block a test reads back. */
function blockOf(id: string) {
	const [found] = protocolNamed(id).blocks ?? [];
	if (found === undefined) throw new Error(`no block in ${id}`);
	return found;
}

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

async function calendarNamed(
	name: string,
	actor: Actor,
): Promise<{ id: string }> {
	const all = await act<{ id: string; displayName: string }[]>(
		"calendars",
		{},
		actor,
	);
	const found = all.find((item) => item.displayName === name);
	if (found === undefined) throw new Error(`no calendar ${name}`);
	return found;
}

/** Runs the pull jobs queued since the last call, once each. */
async function runPulls(): Promise<void> {
	const pending = host.enqueued
		.slice(seen)
		.filter((job) => job.name === `${CAL}/pull`);
	seen = host.enqueued.length;
	for (const job of pending) {
		await host.runJob(CAL, "pull", job.payload);
	}
}

const attributesOf = (id: string) => blockOf(id).data;

/** The events the block shows for a protocol, read as the system actor (the testkit grants internal read to it). */
async function shownBy(id: string) {
	return act<{
		mode: string;
		events: { title: string }[];
		addable: { name: string }[];
	}>("blockEvents", { protocolId: id, attributes: attributesOf(id) }, SYSTEM);
}

describe("the calendar block: live view", () => {
	it("shows the events of the shared calendars the block names", async () => {
		const answer = await shownBy("live");
		expect(answer.mode).toBe("live");
		expect(answer.events.map((event) => event.title)).toEqual(["Offsite"]);
		expect(answer.addable.map((item) => item.name)).toEqual(["Office"]);
	});

	it("shows no events for a block that names no calendar", async () => {
		const answer = await shownBy("empty");
		expect(answer.events).toEqual([]);
		expect(answer.addable).toEqual([]);
	});

	it("shows at most the number of events the block's max sets", async () => {
		const answer = await shownBy("limited");
		expect(answer.events).toHaveLength(1);
	});

	it("offers no add-event choice when the user may not create events", async () => {
		denyCreate = true;
		try {
			const answer = await shownBy("live");
			expect(answer.addable).toEqual([]);
		} finally {
			denyCreate = false;
		}
	});

	it("shows a saved or published protocol its captured list, not the calendars", async () => {
		const answer = await shownBy("published");
		expect(answer).toEqual({ mode: "captured", events: [], addable: [] });
	});

	it("refuses a reader who may not read the draft's internal text", async () => {
		await expect(
			act(
				"blockEvents",
				{ protocolId: "live", attributes: attributesOf("live") },
				ANA,
			),
		).rejects.toThrow("error_forbidden");
	});

	it("refuses a block that names a calendar which is not shared", async () => {
		await expect(
			act(
				"blockEvents",
				{ protocolId: "private", attributes: attributesOf("private") },
				SYSTEM,
			),
		).rejects.toThrow("error_calendar_not_shared");
	});

	it("refuses attributes that are not a valid block", async () => {
		await expect(
			act(
				"blockEvents",
				{ protocolId: "bad", attributes: attributesOf("bad") },
				SYSTEM,
			),
		).rejects.toThrow("error_block_invalid");
	});

	it("names a protocol that does not exist", async () => {
		await expect(
			act("blockEvents", { protocolId: "nope", attributes: {} }, SYSTEM),
		).rejects.toThrow("error_protocol_not_found");
	});
});

describe("the view of a calendar block where a protocol is read", () => {
	const load = (id: string, reader: ActorRef, lang = "calendar") =>
		host
			.surfaces(CAL)
			.views.find((view) => view.lang === lang)!
			.load(
				{
					protocolId: id,
					version: "internal",
					blocks: [{ attributes: attributesOf(id), body: "" }],
				},
				reader,
			);

	it("has the events of now in a draft whose internal text the reader may read", async () => {
		for (const lang of ["calendar", "upcoming"]) {
			const [view] = (await load("live", SYSTEM, lang)) as EventsViewData[];
			expect(view!.events).toMatchObject([
				{
					title: "Offsite",
					start: "2027-03-02",
					allDay: true,
					calendar: { name: "Office", scope: "shared" },
				},
			]);
			// The view needs neither the event's link nor who wrote it.
			expect(Object.keys(view!.events![0]!)).not.toContain("url");
		}
	});

	it("leaves out the end of an event that has none", async () => {
		const href = "/dav/calendars/office/office/briefing.ics";
		office.externalWrite(
			href,
			ics([
				"UID:briefing@x",
				"DTSTAMP:20261201T100000Z",
				"DTSTART:20270303T090000Z",
				"SUMMARY:Briefing",
			]),
		);
		await runPulls();
		const [view] = (await load("live", SYSTEM)) as EventsViewData[];
		const [offsite, briefing] = view!.events!;
		expect(offsite).toHaveProperty("end");
		expect(briefing).toMatchObject({ title: "Briefing", allDay: false });
		expect(briefing).not.toHaveProperty("end");
		office.externalRemove(href);
		await runPulls();
		const [after] = (await load("live", SYSTEM)) as EventsViewData[];
		expect(after!.events).toHaveLength(1);
	});

	it("leaves everybody else to the captured list", async () => {
		await expect(load("live", ANA)).resolves.toEqual([{}]);
		await expect(load("live", { kind: "anonymous" })).resolves.toEqual([{}]);
		await expect(load("published", SYSTEM)).resolves.toEqual([{}]);
	});

	it("leaves a block that is not valid or names a calendar that is not shared to its captured list", async () => {
		await expect(load("bad", SYSTEM)).resolves.toEqual([{}]);
		await expect(load("private", SYSTEM)).resolves.toEqual([{}]);
	});

	it("fails when the calendars cannot be read, so that the page shows the plain block", async () => {
		const failure = new Error("no connection");
		const read = vi.spyOn(host.db(CAL), "select").mockImplementation(() => {
			throw failure;
		});
		try {
			await expect(load("live", SYSTEM)).rejects.toThrow("no connection");
		} finally {
			read.mockRestore();
		}
	});
});

describe("the calendar block: capture", () => {
	it("refuses somebody who may not edit the protocol", async () => {
		const before = { ...blockOf("capture") };
		await expect(
			act("captureNow", { protocolId: "capture" }, ANA),
		).rejects.toThrow(AccessDenied);
		expect(blockOf("capture")).toEqual(before);
	});

	it("captures the list into the body as an edit of the caller, and stamps it", async () => {
		await act("captureNow", { protocolId: "capture" }, BEN);
		const captured = blockOf("capture");
		expect(captured.body).toBe("- 2027-03-02 Offsite (Office)");
		expect(String(captured.data["captured"])).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		// The other plugin's block is left as it is.
		expect(protocolNamed("capture").blocks?.[1]?.body).toBe("Notes");
	});

	it("writes nothing again when the list did not change", async () => {
		const before = { ...blockOf("capture") };
		await act("captureNow", { protocolId: "capture" }, BEN);
		expect(blockOf("capture")).toEqual(before);
	});

	it("captures the events a new shared event adds, once it is created", async () => {
		const created = await act<{ href: string }>(
			"createSharedEvent",
			{
				calendarId: officeId,
				title: "Planning",
				start: "2027-03-05",
				allDay: true,
			},
			BEN,
		);
		expect(created.href).toMatch(/\.ics$/);
		// The mirror holds the new event at once: no pull has run.
		const answer = await shownBy("live");
		expect(answer.events.map((event) => event.title)).toEqual([
			"Offsite",
			"Planning",
		]);
		await act("captureNow", { protocolId: "capture" }, BEN);
		expect(blockOf("capture").body).toBe(
			"- 2027-03-02 Offsite (Office)\n- 2027-03-05 Planning (Office)",
		);
	});

	it("refuses to capture a block that names a calendar which is not shared", async () => {
		await expect(
			act("captureNow", { protocolId: "private" }, BEN),
		).rejects.toThrow("error_calendar_not_shared");
	});

	it("does nothing for a protocol without blocks, or one that is not a draft", async () => {
		await act("captureNow", { protocolId: "plain" }, BEN);
		await act("captureNow", { protocolId: "published" }, BEN);
		expect(blockOf("published").body).toBe("- 2027-03-02 Offsite (Office)");
	});

	it("does nothing for a protocol that does not exist", async () => {
		await act("captureNow", { protocolId: "nope" }, BEN);
	});

	it("skips a block that is not valid, and captures the others", async () => {
		await act("captureNow", { protocolId: "bad" }, BEN);
		expect(blockOf("bad").body).toBe("");
	});

	it("captures the list before a publish, and vetoes a publish that names a private calendar", async () => {
		await host.hooks.run(
			"protocol.before-publish",
			{ protocolId: "publish-live", typeId: "type-block" },
			{ tx: host.db(CAL) },
		);
		expect(blockOf("publish-live").body).toBe(
			"- 2027-03-02 Offsite (Office)\n- 2027-03-05 Planning (Office)",
		);
		await expect(
			host.hooks.run(
				"protocol.before-publish",
				{ protocolId: "publish-private", typeId: "type-block" },
				{ tx: host.db(CAL) },
			),
		).rejects.toThrow();
	});

	it("captures again after each save of a draft, and skips a refused calendar there", async () => {
		await host.hooks.run(
			"document.draft-saved",
			{ protocolId: "capture", typeId: "type-block" },
			{ tx: host.db(CAL) },
		);
		await host.hooks.run(
			"document.draft-saved",
			{ protocolId: "private", typeId: "type-block" },
			{ tx: host.db(CAL) },
		);
		await host.deliverEvents();
		expect(blockOf("capture").body).toBe(
			"- 2027-03-02 Offsite (Office)\n- 2027-03-05 Planning (Office)",
		);
		expect(blockOf("private").body).toBe("");
	});
});

describe("confidentiality of the calendar block", () => {
	it("a public reader gets no live events of a draft, and no internal block is captured", async () => {
		await expect(
			act(
				"blockEvents",
				{
					protocolId: "draft-internal",
					attributes: attributesOf("draft-internal"),
				},
				ANA,
			),
		).rejects.toThrow("error_forbidden");
		await act("captureNow", { protocolId: "draft-internal" }, BEN);
		const [publicBlock, internalBlock] =
			protocolNamed("draft-internal").blocks ?? [];
		expect(publicBlock?.body).toBe(
			"- 2027-03-02 Offsite (Office)\n- 2027-03-05 Planning (Office)",
		);
		// The internal block is never passed to a write, so its text stays as it was.
		expect(internalBlock?.body).toBe("SECRET-ROOM-MARK");
		expect(JSON.stringify(publicBlock)).not.toContain("SECRET-ROOM-MARK");
	});

	it("a public reader of a published protocol gets its captured list and no live events", async () => {
		const answer = await act(
			"blockEvents",
			{ protocolId: "published", attributes: attributesOf("published") },
			ANA,
		);
		expect(answer).toEqual({ mode: "captured", events: [], addable: [] });
	});
});

describe("creating an event from the block", () => {
	it("refuses a calendar that is not shared", async () => {
		await expect(
			act(
				"createSharedEvent",
				{
					calendarId: workId,
					title: "Private",
					start: "2027-03-06",
					allDay: true,
				},
				BEN,
			),
		).rejects.toThrow("error_calendar_not_found");
	});

	it("refuses an unknown calendar", async () => {
		await expect(
			act(
				"createSharedEvent",
				{
					calendarId: "nope",
					title: "Unknown",
					start: "2027-03-06",
					allDay: true,
				},
				BEN,
			),
		).rejects.toThrow("error_calendar_not_found");
	});
});
