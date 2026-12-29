import type { MeetingsExports } from "./types.ts";
import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { definePlugin } from "@tingbok/plugin-sdk";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { meeting } from "./schema.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const MEETINGS = "builtin:meetings" as PluginId;
const CALENDAR = "builtin:calendar" as PluginId;
const ROOMS = "acme:rooms" as PluginId;
const BOARD = "type-board";
const PROTOCOL = "protocol-board-1";
/** A stand-in transaction: the testkit's hook engine only needs an object for the after points. */
const TX = {} as never;

/** What the fake calendar records: the events written, the events removed and the source kinds registered. */
const calendar = {
	upserts: [] as { input: Record<string, unknown>; context: unknown }[],
	removes: [] as string[],
	kinds: [] as { id: string }[],
	attendees: [] as {
		id: string;
		personId?: string;
		name: string;
		reply?: string;
	}[],
};

/** A meeting block of the fake protocol, as the testkit's tree serves it. */
function meetingBlock(data: Record<string, unknown>) {
	return {
		pluginId: MEETINGS,
		lang: "meeting",
		access: "public" as const,
		data,
		body: "",
	};
}

const block = meetingBlock({
	id: "N-1",
	date: "2027-02-01 19:00",
	title: "Budget",
	location: "Room 2",
	agenda: ["Budget"],
});

/** A draft: it has no published text, and its public meeting and internal meeting are in its current text. */
const DRAFT = "protocol-board-draft";
/** A published protocol without meeting blocks, for the approval without `builtin:motions`. */
const PUBLISHED = "protocol-board-published";
const draftBlocks = [
	{
		pluginId: MEETINGS,
		lang: "meeting",
		access: "public" as const,
		data: { id: "N-2", date: "2027-03-01 19:00", title: "Draft meeting" },
		body: "",
	},
	{
		pluginId: MEETINGS,
		lang: "meeting",
		access: "internal" as const,
		data: { id: "N-3", date: "2027-03-08 19:00", title: "Secret meeting" },
		body: "",
	},
];

const protocols = [
	{
		id: PROTOCOL,
		slug: "board-2027-01-10",
		typeId: BOARD,
		publicText: "",
		internalText: "",
		blocks: [block],
	},
	{
		id: DRAFT,
		slug: "board-draft",
		typeId: BOARD,
		publicText: "",
		internalText: "",
		blocks: draftBlocks,
	},
	{
		id: PUBLISHED,
		slug: "board-2026-12-01",
		typeId: BOARD,
		date: "2026-12-01",
		status: "published" as const,
		publicText: "## Minutes\n",
		internalText: "## Minutes\n",
	},
];

const database = await useTestDatabase();
let host: TestHost;

const calendarMessages = sampleMessages("plugin_builtin_calendar_", [
	"title",
	"description",
]);

/** The fake calendar plugin: the exports `builtin:meetings` writes events through. */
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
			upsertEvent: async (input: Record<string, unknown>, context: unknown) => {
				calendar.upserts.push({ input, context });
			},
			removeEvent: async (sourceKey: string) => {
				calendar.removes.push(sourceKey);
			},
			// The real registry is a map keyed by the kind, so a repeated registration changes nothing.
			attendeesOf: async () => calendar.attendees,
			registerSourceKind: (kind: { id: string }) => {
				if (!calendar.kinds.some((known) => known.id === kind.id)) {
					calendar.kinds.push(kind);
				}
			},
		}),
	} as never,
};

/** What the fake rooms plugin supplies as the URL of a meeting. */
const rooms = { url: undefined as unknown, asked: [] as unknown[] };

/** A plugin that runs rooms: it supplies the URLs through the hook point of `builtin:meetings`. */
const fakeRooms: TestPlugin = {
	manifest: definePlugin({
		id: ROOMS,
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: calendarMessages.m.title as never,
		description: calendarMessages.m.description as never,
		dependencies: { required: { [MEETINGS]: "*" } },
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			ctx.hooks.resolve("builtin:meetings/meeting.url", (input) => {
				rooms.asked.push(input);
				return rooms.url as string | undefined;
			});
		},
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
			fakeRooms,
		],
		database: databaseFromEnv(database.env),
		protocols,
		types: [
			{
				id: BOARD,
				name: "Board",
				shortName: "Board",
				readers: { everyone: false, groups: ["board", "staff"] },
				recurrence: {
					rrule: "FREQ=MONTHLY;BYDAY=1TU",
					dtstart: "2027-01-05T19:00:00",
				},
			},
		],
	});
	expect([...host.failures]).toEqual([]);
	return async () => host.close();
});

/** Runs the compile hook of the fixture protocol, then the handlers of the events it recorded. */
async function compile(): Promise<void> {
	await host.hooks.core.run(
		"protocol.compiled",
		{ protocolId: PROTOCOL, typeId: BOARD },
		{ tx: TX },
	);
	await host.deliverEvents();
}

/** Runs the publish hook of the fixture protocol, then its handlers. */
async function publish(): Promise<void> {
	await host.hooks.core.run(
		"protocol.publish",
		{ protocolId: PROTOCOL, typeId: BOARD },
		{ tx: TX },
	);
	await host.deliverEvents();
}

/** The meetings a protocol has still to come, as its sidebar card asks for them. */
async function nextFor(actor: { kind: "user" | "system"; id?: string }) {
	const action = host.action(MEETINGS, "nextMeetings")!;
	return action.def.handler(
		{ protocolId: PROTOCOL } as never,
		{ db: host.db(MEETINGS), actor } as never,
	) as Promise<{
		meetings: {
			meetingId: string;
			date: string;
			title?: string;
			location?: string;
			protocolId?: string;
			slug?: string;
		}[];
	}>;
}

async function setTypeSettings(values: Record<string, unknown>) {
	await host
		.settingsOf(MEETINGS)!
		.type(BOARD)
		.set(values as never, { actor: { kind: "plugin", id: MEETINGS } });
}

describe("the answers to a meeting's invitation", () => {
	it("are given by person to those who may read its internal parts", async () => {
		calendar.attendees = [
			{ id: "a-1", personId: "P-1", name: "Ana", reply: "declined" },
			{ id: "a-2", personId: "P-2", name: "Ben" },
			{ id: "a-3", name: "Gus", reply: "accepted" },
		];
		const exported = host.exportsOf(MEETINGS) as MeetingsExports;
		expect(await exported.repliesOf(PROTOCOL)).toEqual([
			{ personId: "P-1", reply: "declined" },
			{ personId: "P-2" },
		]);
		expect(
			await host.as({ kind: "user", id: "reader" }, () =>
				exported.repliesOf(PROTOCOL),
			),
		).toEqual([]);
		calendar.attendees = [];
	});
});

describe("the meeting planning", () => {
	it("plans nothing at a compile while the type does not create at compile", async () => {
		await compile();
		expect((await nextFor({ kind: "system" })).meetings).toEqual([]);
	});

	it("plans the meeting at a compile once the type creates at compile, and finds it on a repeat", async () => {
		await setTypeSettings({ createAtCompile: true });
		await compile();
		await compile();
		const { meetings } = await nextFor({ kind: "system" });
		expect(meetings).toEqual([
			expect.objectContaining({
				meetingId: "N-1",
				date: "2027-02-01 19:00",
				title: "Budget",
				location: "Room 2",
				protocolId: expect.any(String),
				slug: expect.any(String),
			}),
		]);
		const rows = await host.db(MEETINGS).select().from(meeting);
		expect(rows).toHaveLength(1);
	});

	it("moves the same planned protocol when the block's date changes, and a publish does not duplicate it", async () => {
		const [before] = (await nextFor({ kind: "system" })).meetings;
		block.data.date = "2027-02-08 18:30";
		await publish();
		const { meetings } = await nextFor({ kind: "system" });
		expect(meetings).toHaveLength(1);
		expect(meetings[0]).toMatchObject({
			protocolId: before!.protocolId,
			date: "2027-02-08 18:30",
		});
	});

	it("hides the planned protocol's address from a reader of the public parts", async () => {
		const { meetings } = await nextFor({ kind: "user", id: "reader" });
		expect(meetings).toHaveLength(1);
		expect(meetings[0]).not.toHaveProperty("protocolId");
		expect(meetings[0]).not.toHaveProperty("slug");
	});

	it("gives the online meeting URL, the block's or else the type's default, to readers of internal parts only", async () => {
		const own = "https://meet.example.org/own";
		const fallback = "https://meet.example.org/default";
		(block.data as Record<string, unknown>).url = own;
		await publish();
		expect((await nextFor({ kind: "system" })).meetings[0]).toMatchObject({
			url: own,
		});
		expect(
			(await nextFor({ kind: "user", id: "reader" })).meetings[0],
		).not.toHaveProperty("url");

		delete (block.data as Record<string, unknown>).url;
		await setTypeSettings({ defaultUrl: fallback });
		await publish();
		expect((await nextFor({ kind: "system" })).meetings[0]).toMatchObject({
			url: fallback,
		});
		expect(
			(await nextFor({ kind: "user", id: "reader" })).meetings[0],
		).not.toHaveProperty("url");
		// The same URL is what other plugins read through the export.
		block.data.date = "2999-02-08 18:30"; // far ahead, so the dashboard lists it whenever the suite runs
		await publish();
		const upcoming = host.action(MEETINGS, "upcomingMeetings")!;
		const listed = (await upcoming.def.handler(
			{} as never,
			{ db: host.db(MEETINGS), actor: { kind: "system" } } as never,
		)) as { meetings: { url?: string }[] };
		expect(listed.meetings[0]?.url).toBe(fallback);
		const exported = host.exportsOf(MEETINGS) as MeetingsExports;
		const { protocolId } = (await nextFor({ kind: "system" })).meetings[0]!;
		expect(await exported.meetingUrlOf(protocolId!)).toBe(fallback);
		expect(
			await host.as({ kind: "user", id: "reader" }, () =>
				exported.meetingUrlOf(protocolId!),
			),
		).toBeUndefined();
		await setTypeSettings({ defaultUrl: "" });
		await publish();
		expect((await nextFor({ kind: "system" })).meetings[0]).not.toHaveProperty(
			"url",
		);
	});

	it("takes the URL another plugin supplies before the type's default, and ignores one that is not allowed", async () => {
		const supplied = "https://rooms.example.org/board";
		const fallback = "https://meet.example.org/default";
		await setTypeSettings({ defaultUrl: fallback });
		rooms.url = supplied;
		rooms.asked = [];
		const [listed] = (await nextFor({ kind: "system" })).meetings;
		expect(listed).toMatchObject({ url: supplied });
		expect(rooms.asked).toEqual([
			{ protocolId: listed!.protocolId, typeId: BOARD },
		]);
		expect(
			(await nextFor({ kind: "user", id: "reader" })).meetings[0],
		).not.toHaveProperty("url");
		for (const refused of ["http://rooms.example.org", "javascript:1", 7]) {
			rooms.url = refused;
			expect((await nextFor({ kind: "system" })).meetings[0]).toMatchObject({
				url: fallback,
			});
		}
		rooms.url = undefined;
		await setTypeSettings({ defaultUrl: "" });
	});

	it("lists the upcoming meetings of the types the caller may read, with the planned address for internal readers only", async () => {
		// Far in the future, so the listing is the same whenever the suite runs.
		block.data.date = "2999-02-08 18:30";
		await publish();
		const action = host.action(MEETINGS, "upcomingMeetings")!;
		const listedFor = async (actor: { kind: "user" | "system"; id?: string }) =>
			(
				await (action.def.handler(
					{} as never,
					{ db: host.db(MEETINGS), actor } as never,
				) as Promise<{ meetings: Record<string, unknown>[] }>)
			).meetings;
		expect(await listedFor({ kind: "system" })).toEqual([
			expect.objectContaining({
				meetingId: "N-1",
				date: "2999-02-08 18:30",
				protocolId: expect.any(String),
				slug: expect.any(String),
			}),
		]);
		const [seenByReader] = await listedFor({ kind: "user", id: "reader" });
		expect(seenByReader).toMatchObject({
			meetingId: "N-1",
			date: "2999-02-08 18:30",
		});
		expect(seenByReader).not.toHaveProperty("protocolId");
		expect(seenByReader).not.toHaveProperty("slug");
	});

	it("deletes the planned protocol when its block is removed and the protocol is compiled again", async () => {
		block.data.date = "2027-02-08 18:30";
		const removed = protocols[0]!.blocks;
		protocols[0]!.blocks = [];
		await compile();
		expect((await nextFor({ kind: "system" })).meetings).toEqual([]);
		expect(await host.db(MEETINGS).select().from(meeting)).toEqual([]);
		protocols[0]!.blocks = removed;
	});

	it("does not plan a meeting whose block has no identity yet", async () => {
		const unassigned = protocols[0]!.blocks;
		protocols[0]!.blocks = [meetingBlock({ date: "2027-03-01", agenda: [] })];
		await compile();
		expect(await host.db(MEETINGS).select().from(meeting)).toEqual([]);
		protocols[0]!.blocks = unassigned;
	});
});

describe("the meeting identity", () => {
	it("gives each new meeting block the next N number, and no number to another kind of block", async () => {
		const assign = host.identityAssign(MEETINGS)!;
		const first = await assign({ kind: "block", lang: "meeting" } as never);
		const second = await assign({ kind: "block", lang: "meeting" } as never);
		expect(first).toMatch(/^N-\d+$/);
		expect(second).toMatch(/^N-\d+$/);
		expect(Number(second!.slice(2))).toBeGreaterThan(Number(first!.slice(2)));
		expect(
			await assign({ kind: "block", lang: "motion" } as never),
		).toBeUndefined();
		expect(await assign({ kind: "task" } as never)).toBeUndefined();
	});
});

describe("a meeting block in an export", () => {
	const render = (block: string, attributes: Record<string, unknown>) =>
		host.hooks.run(
			"export.pdf.block" as never,
			{
				...{ protocolId: "p-1", typeId: BOARD, version: "public" },
				...{ block, attributes, body: "" },
			} as never,
			{ inner: async () => "<p>Notes</p>" } as never,
		);

	it("prints its fields above its text, and leaves everything else to core", async () => {
		const own = String(await render("meeting", { date: "2027-02-01" }));
		expect(own).toMatch(/^<p>.*2027-02-01.*<p>Notes<\/p>$/);
		expect(await render("meeting", {})).toBe("<p>Notes</p>");
		expect(await render("motion", { date: "2027-02-01" })).toBe("<p>Notes</p>");
	});
});

describe("the calendar events of meetings", () => {
	it("writes the protocol's event for everyone who may read the type, through the calendar plugin", async () => {
		calendar.upserts.length = 0;
		await host.hooks.core.run(
			"protocol.create",
			{ protocolId: PROTOCOL, typeId: BOARD, date: "2027-01-10" },
			{ tx: TX },
		);
		await host.deliverEvents();
		expect(calendar.upserts).toEqual([
			{
				input: expect.objectContaining({
					sourceKey: `builtin:meetings/meeting:${PROTOCOL}`,
					audience: { groups: ["board", "staff"], sharedCalendar: true },
				}),
				context: { protocolId: PROTOCOL },
			},
		]);
	});

	it("offers the source kind of meetings to the calendar once, when the plugin starts", () => {
		expect(calendar.kinds).toEqual([
			expect.objectContaining({ id: "meeting", defaultEnabled: true }),
		]);
	});

	it("removes the event when pushes are switched off for the type", async () => {
		await setTypeSettings({ pushToCalendars: false });
		calendar.removes.length = 0;
		await host.hooks.core.run(
			"protocol.update-meta",
			{ protocolId: PROTOCOL, typeId: BOARD },
			{ tx: TX },
		);
		await host.deliverEvents();
		expect(calendar.removes).toEqual([`builtin:meetings/meeting:${PROTOCOL}`]);
		await setTypeSettings({ pushToCalendars: true });
	});

	it("removes the event when the protocol is deleted", async () => {
		calendar.removes.length = 0;
		await host.hooks.core.run(
			"protocol.delete",
			{ protocolId: PROTOCOL, typeId: BOARD },
			{ tx: TX },
		);
		await host.deliverEvents();
		expect(calendar.removes).toEqual([`builtin:meetings/meeting:${PROTOCOL}`]);
	});
});

describe("the recurrence job", () => {
	it("is queued for the next run, keyed, once the plugin is enabled", async () => {
		await host
			.db(MEETINGS)
			.transaction((tx) =>
				host.hooks.run("plugin.enable", { pluginId: MEETINGS }, { tx }),
			);
		await host.deliverEvents();
		expect(host.enqueued.some((job) => job.name.endsWith("recurrence"))).toBe(
			true,
		);
	});

	it("ignores the enablement of another plugin, and the hooks of a protocol that does not exist", async () => {
		const queued = host.enqueued.length;
		await host
			.db(MEETINGS)
			.transaction((tx) =>
				host.hooks.run("plugin.enable", { pluginId: CALENDAR }, { tx }),
			);
		await host.deliverEvents();
		expect(host.enqueued.length).toBe(queued);
		await expect(
			host.hooks.core.run(
				"protocol.compiled",
				{ protocolId: "no-such-protocol", typeId: BOARD },
				{ tx: TX },
			),
		).resolves.toBeUndefined();
		await expect(
			host.hooks.core.run(
				"protocol.publish",
				{ protocolId: "no-such-protocol", typeId: BOARD },
				{ tx: TX },
			),
		).resolves.toBeUndefined();
		await expect(
			host.hooks.core.run("protocol.create", {} as never, { tx: TX }),
		).resolves.toBeUndefined();
		await host.deliverEvents();
	});

	it("runs without error for a type with a recurrence", async () => {
		await expect(host.runJob(MEETINGS, "recurrence")).resolves.toBeUndefined();
	});

	it("plans the public meeting of a draft at a compile, and never the one inside an internal scope", async () => {
		await setTypeSettings({ createAtCompile: true });
		await host.hooks.core.run(
			"protocol.compiled",
			{ protocolId: DRAFT, typeId: BOARD },
			{ tx: TX },
		);
		await host.deliverEvents();
		const rows = await host
			.db(MEETINGS)
			.select()
			.from(meeting)
			.where(eq(meeting.sourceProtocolId, DRAFT));
		expect(rows).toEqual([
			expect.objectContaining({
				id: "N-2",
				date: "2027-03-01 19:00",
				title: "Draft meeting",
				plannedProtocolId: expect.any(String),
			}),
		]);
	});
});

describe("the actions' connections", () => {
	it("answers two sidebar cards at once, each inside its own transaction, without waiting for a second connection", async () => {
		const action = host.action(MEETINGS, "nextMeetings")!;
		// Each call holds a connection of the plugin's pool (two) in its transaction and runs its queries on it.
		// A query on the pool instead would wait for the other call's connection, and both would wait forever.
		const askInTransaction = () =>
			host
				.db(MEETINGS)
				.transaction(
					(tx) =>
						action.def.handler(
							{ protocolId: PROTOCOL } as never,
							{ db: tx, actor: { kind: "system" } } as never,
						) as Promise<unknown>,
				);
		await expect(
			Promise.all([askInTransaction(), askInTransaction()]),
		).resolves.toEqual([
			expect.objectContaining({ meetings: expect.any(Array) }),
			expect.objectContaining({ meetings: expect.any(Array) }),
		]);
	}, 10_000);
});

describe("the approval without builtin:motions", () => {
	const run = (name: string, input: Record<string, unknown>) =>
		host.db(MEETINGS).transaction(async (tx) =>
			host.action(MEETINGS, name)!.def.handler(
				input as never,
				{
					db: tx,
					actor: { kind: "user", id: "editor" },
				} as never,
			),
		);

	it("offers no motions and refuses an approval motion", async () => {
		const form = (await run("approvalForm", { protocolId: PUBLISHED })) as {
			motions?: unknown;
			approval: unknown;
		};
		expect(form).not.toHaveProperty("motions");
		expect(form.approval).toEqual({ state: "unapproved" });
		await expect(
			run("setApproval", {
				protocolId: PUBLISHED,
				kind: "motion",
				motionId: "M-1",
			}),
		).rejects.toMatchObject({ name: "ActionAbort" });
	});

	it("approves by hand", async () => {
		await expect(
			run("setApproval", {
				protocolId: PUBLISHED,
				kind: "meeting",
				date: "2026-12-01",
			}),
		).resolves.toEqual({ state: "approved", date: "2026-12-01", stale: false });
	});
});
