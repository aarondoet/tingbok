import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { meeting } from "./schema.ts";
import server from "./server.ts";
import type { MeetingsExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

/* The meetings still to come as other plugins hear about them (the events) and read them (`upcoming`). */
const MEETINGS = "builtin:meetings" as PluginId;
const BOARD = "type-board";
const CLUB = "type-club";
const TX = {} as never;

const made = (
	id: string,
	date: string,
	over: Partial<TestProtocol> = {},
): TestProtocol => ({
	id,
	slug: id,
	typeId: BOARD,
	date,
	status: "planned",
	publicText: "",
	internalText: "",
	...over,
});
const at = (location: string) => `---\nlocation: ${location}\n---\n`;

const protocols: TestProtocol[] = [
	made("p-board", "2999-02-01T19:00", { publicText: at("Room 2") }),
	made("p-second", "2999-03-01"),
	made("p-club", "2999-01-15", { typeId: CLUB }),
	made("p-past", "2020-01-01"),
	made("p-draft", "2999-02-02", { status: "draft" }),
];

const database = await useTestDatabase();
const host: TestHost = await createTestHost({
	plugins: [
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
	],
	database: databaseFromEnv(database.env),
	protocols,
	protocolAccess: { internal: ["member"], edit: [] },
	types: [
		{ id: BOARD, name: "Board", shortName: "Board" },
		{ id: CLUB, name: "Club", shortName: "Club" },
	],
});
afterAll(() => host.close());

/** Runs the handlers of a core event of a protocol, as often as asked. */
async function fire(point: string, protocolId: string, times = 1) {
	for (let run = 0; run < times; run += 1) {
		await host.hooks.core.run(
			point as never,
			{ protocolId, typeId: BOARD } as never,
			{ tx: TX },
		);
	}
	await host.deliverEvents();
}

/** The events of meetings since the last call. */
let seen = 0;
async function events() {
	// raw-sql: the plugin's own outbox, read as the migrating login.
	const rows =
		await host.admin`SELECT name, payload FROM plugin_builtin_meetings._outbox WHERE name LIKE 'builtin:meetings/meeting.%' ORDER BY id`;
	const fresh = rows
		.slice(seen)
		.map(({ name, payload }) => [name.split(".").at(-1), payload]);
	seen = rows.length;
	return fresh;
}

describe("the events of a meeting", () => {
	const [board] = protocols as [TestProtocol];
	const event = { protocolId: "p-board", typeId: BOARD };

	it("say once that it is planned, moved and cancelled, however often the hooks run", async () => {
		await fire("protocol.create", "p-board", 2);
		await fire("document.indexed", "p-board");
		expect(await events()).toEqual([
			["planned", { ...event, date: "2999-02-01 19:00", location: "Room 2" }],
		]);

		board.date = "2999-02-08";
		await fire("document.indexed", "p-board", 2);
		board.publicText = "";
		await fire("document.indexed", "p-board");
		board.publicText = at("Room 3");
		await fire("document.indexed", "p-board");
		expect(await events()).toEqual([
			[
				"moved",
				{
					...event,
					date: "2999-02-08",
					location: "Room 2",
					from: { date: "2999-02-01 19:00", location: "Room 2" },
				},
			],
			[
				"moved",
				{
					...event,
					date: "2999-02-08",
					from: { date: "2999-02-08", location: "Room 2" },
				},
			],
			[
				"moved",
				{
					...event,
					date: "2999-02-08",
					location: "Room 3",
					from: { date: "2999-02-08" },
				},
			],
		]);

		protocols.splice(protocols.indexOf(board), 1);
		await fire("protocol.delete", "p-board", 2);
		expect(await events()).toEqual([
			["cancelled", { ...event, date: "2999-02-08", location: "Room 3" }],
		]);
		board.date = "2999-02-01T19:00";
		board.publicText = at("Room 2");
		protocols.unshift(board);
	});

	it("follow the date and place that the text of the planned protocol names", async () => {
		// The host keeps the date a protocol was planned with until it begins.
		board.date = "2999-02-01";
		const text = (lines: string) => `---\n${lines}\n---\n`;
		board.publicText = text("date: 2999-02-01 19:00\nlocation: Room 2");
		await fire("protocol.create", "p-board");
		board.publicText = text("date: 2999-04-01 18:30\nlocation: Room 2");
		await fire("document.indexed", "p-board", 2);
		expect(await events()).toEqual([
			["planned", { ...event, date: "2999-02-01 19:00", location: "Room 2" }],
			[
				"moved",
				{
					...event,
					date: "2999-04-01 18:30",
					location: "Room 2",
					from: { date: "2999-02-01 19:00", location: "Room 2" },
				},
			],
		]);
		// While somebody is typing there may be no valid date, or no valid YAML.
		for (const typed of ["date: 2999-04-0", "location: [", "date: null"]) {
			board.publicText = text(typed);
			await fire("document.indexed", "p-board");
		}
		await fire("document.indexed", "p-draft");
		await fire("document.indexed", "p-unknown");
		expect(await events()).toEqual([]);

		// It is listed under the new date, also when the host's date is over.
		board.date = "2020-02-01";
		board.publicText = text("date: 2999-04-01 18:30");
		const { upcoming } = host.exportsOf(MEETINGS) as MeetingsExports;
		const listed = (await upcoming({ typeId: BOARD })).map(
			({ protocolId, date }) => [protocolId, date],
		);
		expect(listed).toEqual([
			["p-second", "2999-03-01"],
			["p-board", "2999-04-01 18:30"],
		]);
		expect(await upcoming({ typeId: BOARD, limit: 1 })).toHaveLength(1);
		// A date in the past is over, whatever date the host lists the protocol under.
		board.date = "2999-02-01";
		board.publicText = text("date: 2020-01-01");
		expect(
			(await upcoming({ typeId: BOARD })).map(({ protocolId }) => protocolId),
		).toEqual(["p-second"]);
		// An unreadable text leaves the date of the host.
		board.publicText = text("location: [");
		expect((await upcoming({ typeId: BOARD }))[0]).toMatchObject({
			protocolId: "p-board",
			date: "2999-02-01",
		});
		board.date = "2999-02-01T19:00";
		board.publicText = at("Room 2");
		await fire("protocol.delete", "p-board");
		await fire("document.indexed", "p-board");
		await events();
	});

	it("say nothing about a meeting that started, and nothing about one that never was planned", async () => {
		await fire("protocol.create", "p-board");
		await events();
		board.status = "in-progress";
		await fire("protocol.status-change", "p-board");
		await fire("protocol.delete", "p-board");
		await fire("protocol.create", "p-draft");
		await fire("protocol.delete", "p-unknown");
		expect(await events()).toEqual([]);
		board.status = "planned";
	});
});

describe("the upcoming meetings", () => {
	const { upcoming } = host.exportsOf(MEETINGS) as MeetingsExports;

	it("are the planned protocols from today on, soonest first, with what their blocks say", async () => {
		await host
			.db(MEETINGS)
			.insert(meeting)
			.values([
				{
					id: "N-1",
					sourceProtocolId: "p-past",
					typeId: BOARD,
					plannedProtocolId: "p-board",
					date: "2999-02-01 19:00",
					title: "Budget",
					url: "https://meet.example.org/board",
				},
				{
					id: "N-2",
					sourceProtocolId: "p-past",
					typeId: BOARD,
					plannedProtocolId: "p-second",
					date: "2999-03-01",
				},
			]);
		expect(await upcoming()).toEqual([
			{
				protocolId: "p-club",
				slug: "p-club",
				typeId: CLUB,
				date: "2999-01-15",
			},
			{
				protocolId: "p-board",
				slug: "p-board",
				typeId: BOARD,
				date: "2999-02-01 19:00",
				title: "Budget",
				location: "Room 2",
				url: "https://meet.example.org/board",
			},
			{
				protocolId: "p-second",
				slug: "p-second",
				typeId: BOARD,
				date: "2999-03-01",
			},
		]);
		const first = await upcoming({ typeId: BOARD, limit: 1 });
		expect(first.map(({ protocolId }) => protocolId)).toEqual(["p-board"]);
		await expect(upcoming({ limit: 201 })).rejects.toThrow();
	});

	it("have no answers while the calendar is off", async () => {
		const { repliesOf } = host.exportsOf(MEETINGS) as MeetingsExports;
		expect(await repliesOf("p-board")).toEqual([]);
	});

	it("give the online meeting URL to readers of the internal parts only, and nothing to visitors", async () => {
		const urls = async (actor: { kind: "user" | "anonymous"; id?: string }) =>
			(await host.as(actor as never, () => upcoming({ typeId: BOARD }))).map(
				({ url }) => url,
			);
		expect(await urls({ kind: "user", id: "member" })).toEqual([
			"https://meet.example.org/board",
			undefined,
		]);
		expect(await urls({ kind: "user", id: "reader" })).toEqual([
			undefined,
			undefined,
		]);
		expect(await urls({ kind: "anonymous" })).toEqual([]);
	});
});
