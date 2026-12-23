/*
 * The read paths of the attendance plugin: the panel's list and its count at a time. Both read only the
 * protocol's front matter, which has no internal scope, and both need internal read (the panel is an
 * editor's): a reader never sees a marker of an internal scope on either path.
 */
import { type PluginId, type SyntaxRoot } from "@tingbok/plugin-sdk";
import {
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
