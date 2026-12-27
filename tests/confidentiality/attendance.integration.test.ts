/*
 * The read paths of the attendance plugin: the panel's list, its count at a time and the exports. All read only the
 * protocol's front matter, which has no internal scope, and all need internal read (the panel is an
 * editor's): a reader never sees a marker of an internal scope on any path.
 */
import { type PluginId, type SyntaxRoot } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import en from "../../src/plugins/builtin/attendance/messages/en.json" with { type: "json" };
import type { AttendanceExports } from "../../src/plugins/builtin/attendance/types.ts";
import { sampleMessages } from "../helpers/plugin-samples.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { INTERNAL_MARKERS, PUBLIC_MARKER, SOURCE_FIXTURE } from "./fixtures.ts";

vi.mock("../../src/plugins/builtin/attendance/i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ATTENDANCE = "builtin:attendance" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const SYSTEM = { kind: "system" } as const;

const database = await useTestDatabase();
const protocols: TestProtocol[] = [];
let host: TestHost;

const call = async (name: string, input: Record<string, unknown>) => {
	const action = host.action(ATTENDANCE, name)!;
	const answer = await host
		.db(ATTENDANCE)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: SYSTEM as never }),
		);
	return JSON.stringify(answer);
};

/** Every marker of an internal scope that `text` shows. */
const leaked = (text: string): string[] =>
	Object.values(INTERNAL_MARKERS).filter((marker) => text.includes(marker));

beforeAll(async () => {
	const peopleManifest = (
		await import("../../src/plugins/builtin/people/manifest.ts")
	).default;
	const peopleServer = (
		await import("../../src/plugins/builtin/people/server.ts")
	).default;
	const manifest = (
		await import("../../src/plugins/builtin/attendance/manifest.ts")
	).default;
	const server = (
		await import("../../src/plugins/builtin/attendance/server.ts")
	).default;
	// The front matter needs no block syntax.
	const registry = createSyntaxRegistry([]);
	// A contact named by the public marker attends; the body holds every kind of internal scope.
	const source = [
		"---",
		"attendees:",
		"  - pub",
		"---",
		"",
		SOURCE_FIXTURE,
	].join("\n");
	protocols.push({
		id: "p-1",
		slug: "p-1",
		title: "p-1",
		typeId: "board",
		date: "2026-03-02",
		status: "published",
		publicText: "",
		internalText: source,
		tree: indexableTree(
			parse(source, registry.parseOptions),
			registry,
		) as SyntaxRoot,
	});
	host = await createTestHost({
		plugins: [
			{
				manifest: peopleManifest,
				server: peopleServer as never,
				migrations: fileURLToPath(
					new URL("../../src/plugins/builtin/people/drizzle", import.meta.url),
				),
			},
			{
				manifest,
				server: server as never,
				migrations: fileURLToPath(
					new URL(
						"../../src/plugins/builtin/attendance/drizzle",
						import.meta.url,
					),
				),
			},
		],
		database: databaseFromEnv(database.env),
		protocols,
		types: [{ id: "board", name: "Board", shortName: "BM" }],
		protocolAccess: { internal: ["u-inside"], edit: [] },
	});
	await host.db(PEOPLE).transaction(async (tx) =>
		host.action(PEOPLE, "createPerson")!.def.handler(
			{
				displayName: PUBLIC_MARKER,
				handle: "pub",
				kind: "contact",
			} as never,
			{ db: tx, actor: SYSTEM as never },
		),
	);
});
afterAll(() => host.close());

describe("the exports of attendance", () => {
	const answers = (actor: ActorRef) =>
		host.as(actor, async () => {
			const exported = host.exportsOf(ATTENDANCE) as AttendanceExports;
			return {
				entries: await exported.attendanceAt("p-1"),
				head: (await exported.headcountNow("p-1")).total,
				guests: (await exported.countNow("p-1")).guests,
				electorate: (await exported.electorateNow("p-1", [{}]))[0]!,
			};
		});

	it("tell somebody without internal read that nothing was recorded", async () => {
		expect(await answers({ kind: "user", id: "u-inside" })).toMatchObject({
			head: 1,
			guests: 1,
			electorate: { recorded: true },
		});
		for (const actor of [
			{ kind: "user", id: "u-reader" },
			{ kind: "anonymous" },
		] as const) {
			expect(await answers(actor)).toEqual({
				entries: [],
				head: 0,
				guests: 0,
				electorate: {
					recorded: false,
					count: { members: 0, weight: 0, represented: 0, guests: 0 },
					voters: [],
					decided: [],
				},
			});
		}
	});
});

describe("attendance keeps internal text from every reader", () => {
	it("asks for internal read on both paths", () => {
		for (const name of ["listAttendance", "count"]) {
			expect(host.action(ATTENDANCE, name)!.def.permission).toBe(
				"core:protocol.read-internal",
			);
		}
	});

	it("reads the fixture, so the test can tell a leak from an empty answer", async () => {
		expect(await call("listAttendance", { protocolId: "p-1" })).toContain(
			PUBLIC_MARKER,
		);
		expect(await call("count", { protocolId: "p-1" })).toContain('"guests":1');
	});

	it.each([
		["listAttendance", { protocolId: "p-1" }],
		["count", { protocolId: "p-1" }],
		["count", { protocolId: "p-1", time: "19:00" }],
	])("%s %o", async (name, input) => {
		expect(leaked(await call(name, input))).toEqual([]);
	});
});
