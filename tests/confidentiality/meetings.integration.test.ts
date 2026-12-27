/*
 * The meetings plugin has two read paths for a reader: the "Next meeting" card of a protocol (`nextMeetings`) and the
 * dashboard's list (`upcomingMeetings`). A reader without internal access gets the meetings of the public parts only:
 * never a meeting that sits inside an internal scope, never a marker of an internal scope, and never the address of
 * a planned protocol. Each internal scope carries a marker, so a leak on either path shows.
 *
 * The approval of the minutes adds the badge (`protocol.badges`, for every reader, the anonymous one included) and
 * the webhook event `protocol.approval-changed`: both carry the state and the date only, never the internal text
 * and never the reference an editor wrote. The approval panel's actions require `core:protocol.edit`.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import en from "../../src/plugins/builtin/meetings/messages/en.json" with { type: "json" };
import { meeting } from "../../src/plugins/builtin/meetings/schema.ts";
import type { MeetingsExports } from "../../src/plugins/builtin/meetings/types.ts";
import { ALL_INTERNAL_MARKERS, PUBLIC_MARKER } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/meetings/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const MEETINGS = "builtin:meetings" as PluginId;
const BOARD = "type-board";
const SOURCE = "protocol-board-source";
/** A published protocol with internal parts, approved by circulation with a reference that names them. */
const APPROVED = "protocol-board-approved";
/** A stand-in transaction: the testkit's hook engine only needs an object for the after points. */
const TX = {} as never;

/** A meeting in the public text: its title is public. */
const publicMeeting = {
	pluginId: MEETINGS,
	lang: "meeting",
	access: "public" as const,
	data: {
		id: "N-1",
		date: "2999-04-01 18:00",
		title: PUBLIC_MARKER,
		location: "Room 1",
	},
	body: "",
};

/** A meeting inside an internal scope: its date and title stay internal, and it is never planned. */
const internalMeeting = {
	pluginId: MEETINGS,
	lang: "meeting",
	access: "internal" as const,
	data: {
		id: "N-2",
		date: "2999-04-08 18:00",
		title: ALL_INTERNAL_MARKERS.join(" "),
	},
	body: "",
};

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const manifest = (
		await import("../../src/plugins/builtin/meetings/manifest.ts")
	).default;
	const server = (await import("../../src/plugins/builtin/meetings/server.ts"))
		.default;
	host = await createTestHost({
		plugins: [
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL(
						"../../src/plugins/builtin/meetings/drizzle",
						import.meta.url,
					),
				),
			},
		],
		database: databaseFromEnv(database.env),
		protocols: [
			{
				id: SOURCE,
				slug: "board-2999-04-01",
				typeId: BOARD,
				publicText: PUBLIC_MARKER,
				internalText: `${PUBLIC_MARKER} ${ALL_INTERNAL_MARKERS.join(" ")}`,
				blocks: [publicMeeting, internalMeeting],
			},
			{
				id: APPROVED,
				slug: "board-2999-03-01",
				typeId: BOARD,
				date: "2999-03-01",
				status: "published",
				publicText: PUBLIC_MARKER,
				internalText: `${PUBLIC_MARKER} ${ALL_INTERNAL_MARKERS.join(" ")}`,
			},
		],
		types: [
			{
				id: BOARD,
				name: "Board",
				shortName: "Board",
				readers: { everyone: false, groups: ["board"] },
			},
		],
	});
	await host
		.settingsOf(MEETINGS)!
		.type(BOARD)
		.set({ createAtCompile: true } as never, {
			actor: { kind: "plugin", id: MEETINGS },
		});
	await host.hooks.core.run(
		"protocol.compiled",
		{ protocolId: SOURCE, typeId: BOARD },
		{ tx: TX },
	);
	await host.deliverEvents();
});

afterAll(async () => {
	await host?.close();
});

/** The markers of internal scopes that a value carries. */
function markersIn(value: unknown): string[] {
	const text = JSON.stringify(value);
	return ALL_INTERNAL_MARKERS.filter((marker) => text.includes(marker));
}

/** Runs the card's action for a protocol as the given actor. */
async function nextFor(actor: { kind: "user" | "system"; id?: string }) {
	const action = host.action(MEETINGS, "nextMeetings")!;
	return (
		await (action.def.handler(
			{ protocolId: SOURCE } as never,
			{ db: host.db(MEETINGS), actor } as never,
		) as Promise<{ meetings: Record<string, unknown>[] }>)
	).meetings;
}

/** Runs the dashboard's action as the given actor. */
async function upcomingFor(actor: { kind: "user" | "system"; id?: string }) {
	const action = host.action(MEETINGS, "upcomingMeetings")!;
	return (
		await (action.def.handler(
			{} as never,
			{
				db: host.db(MEETINGS),
				actor,
			} as never,
		) as Promise<{ meetings: Record<string, unknown>[] }>)
	).meetings;
}

describe("confidentiality of the meetings read paths", () => {
	it("an internal reader sees the meetings and the planned address, so the suite is not vacuous", async () => {
		expect(markersIn({ text: ALL_INTERNAL_MARKERS.join(" ") })).toEqual(
			ALL_INTERNAL_MARKERS,
		);
		const meetings = await nextFor({ kind: "system" });
		expect(meetings).toEqual([
			expect.objectContaining({
				meetingId: "N-1",
				protocolId: expect.any(String),
				slug: expect.any(String),
			}),
		]);
	});

	it("the card gives a public reader the public meeting only, with no internal marker and no address", async () => {
		const meetings = await nextFor({ kind: "user", id: "reader" });
		expect(meetings).toEqual([expect.objectContaining({ meetingId: "N-1" })]);
		expect(markersIn(meetings)).toEqual([]);
		expect(meetings[0]).not.toHaveProperty("protocolId");
		expect(meetings[0]).not.toHaveProperty("slug");
	});

	it("the dashboard gives a public reader no meeting of an internal scope and no internal marker", async () => {
		const meetings = await upcomingFor({ kind: "user", id: "reader" });
		expect(meetings.map((found) => found.meetingId)).toEqual(["N-1"]);
		expect(markersIn(meetings)).toEqual([]);
		expect(meetings[0]).not.toHaveProperty("protocolId");
		expect(meetings[0]).not.toHaveProperty("slug");
	});

	it("plans no meeting of an internal scope, so no read path can name its planned protocol", async () => {
		const rows = await host
			.db(MEETINGS)
			.select()
			.from(meeting)
			.where(eq(meeting.sourceProtocolId, SOURCE));
		expect(rows.map((row) => row.id)).toEqual(["N-1"]);
	});

	it("the approval badge and its event carry no internal text and no reference", async () => {
		const set = host.action(MEETINGS, "setApproval")!;
		await host.db(MEETINGS).transaction(async (tx) =>
			set.def.handler(
				{
					protocolId: APPROVED,
					kind: "circulation",
					reference: ALL_INTERNAL_MARKERS.join(" "),
				} as never,
				{ db: tx, actor: { kind: "user", id: "editor" } } as never,
			),
		);
		const badges = await host.hooks.core.run("protocol.badges", {
			protocolId: APPROVED,
			typeId: BOARD,
			actor: { kind: "anonymous" },
		});
		expect(badges).not.toEqual([]);
		expect(markersIn(badges)).toEqual([]);
		// raw-sql: the plugin's own outbox (the webhook payloads), read as the migrating login.
		const events =
			await host.admin`SELECT payload FROM plugin_builtin_meetings._outbox WHERE name = 'builtin:meetings/protocol.approval-changed'`;
		expect(events).toHaveLength(1);
		expect(markersIn(events)).toEqual([]);
	});

	it("other plugins that act for a reader get the state of an approval only, never its reference", async () => {
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		// The approval of the test before: by circulation, with a reference full of internal markers.
		expect(markersIn(await api.approvalOf(APPROVED))).not.toEqual([]);
		const seen = await host.as({ kind: "user", id: "reader" }, () =>
			api.approvalOf(APPROVED),
		);
		expect(seen).toEqual({ state: "circulation", stale: false });
	});

	it("the upcoming meetings of other plugins and the events of a meeting carry no internal marker", async () => {
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		const seen = await host.as({ kind: "user", id: "reader" }, () =>
			api.upcoming(),
		);
		expect(seen.map(({ title }) => title)).toContain(PUBLIC_MARKER);
		expect(markersIn(seen)).toEqual([]);
		expect(seen.filter((found) => "url" in found)).toEqual([]);

		await host.hooks.core.run(
			"protocol.create",
			{ protocolId: seen[0]!.protocolId, typeId: BOARD } as never,
			{ tx: TX },
		);
		await host.deliverEvents();
		// raw-sql: the plugin's own outbox (the webhook payloads), read as the migrating login.
		const events =
			await host.admin`SELECT payload FROM plugin_builtin_meetings._outbox WHERE name = 'builtin:meetings/meeting.planned'`;
		expect(events).toHaveLength(1);
		expect(markersIn(events)).toEqual([]);
	});
});
