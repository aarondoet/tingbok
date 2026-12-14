import type { PluginId, SyntaxRoot } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { attendance } from "./schema.ts";
import type { People } from "./service.ts";
import { rebuildProtocol } from "./service.ts";
import type { AttendanceExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ATTENDANCE = "builtin:attendance" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MANAGER = { kind: "user", id: "admin-1" } as const;

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	const people = await import("../people/manifest.ts");
	const peopleServer = await import("../people/server.ts");
	const attendance = await import("./manifest.ts");
	const attendanceServer = await import("./server.ts");
	host = await createTestHost({
		plugins: [
			{
				manifest: people.default,
				server: peopleServer.default as never,
				migrations: fileURLToPath(
					new URL("../people/drizzle", import.meta.url),
				),
			},
			{
				manifest: attendance.default,
				server: attendanceServer.default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
	});
	return async () => host.close();
});

/** The people registry as the attendance plugin reaches it. */
const peopleAccess = () => host.exportsOf(PEOPLE) as People;
const attendanceExports = () => host.exportsOf(ATTENDANCE) as AttendanceExports;

/** Creates a person through the people plugin's action, as the admin would. */
async function createPerson(input: Record<string, unknown>): Promise<string> {
	const action = host.action(PEOPLE, "createPerson")!;
	const out = (await host
		.db(PEOPLE)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		)) as { ok: true; value: { personId: string } };
	return out.value.personId;
}

/** A syntax tree whose leading YAML node carries the protocol's front matter. */
function treeOf(frontMatter: string): SyntaxRoot {
	return {
		type: "root",
		children: [{ type: "yaml", value: frontMatter }],
	} as unknown as SyntaxRoot;
}

/** Rebuilds a protocol's rows from a front matter text, as the indexer's event does. */
async function index(protocolId: string, frontMatter: string) {
	await rebuildProtocol(
		{
			db: () => host.db(ATTENDANCE),
			people: peopleAccess(),
			readTree: async () => treeOf(frontMatter),
		},
		protocolId,
	);
}

describe("the attendance rows", () => {
	it("resolves handles, persons and guests, and leaves out a guest without an id", async () => {
		const anna = await createPerson({
			displayName: "Anna Bauer",
			kind: "contact",
			handle: "anna",
		});
		const guest = await createPerson({ displayName: "Max", kind: "guest" });
		await index(
			"p-1",
			[
				"attendees:",
				"  - anna",
				`  - { person: anna, from: "18:30", role: chair }`,
				`  - { guest: Max, id: ${guest} }`,
				"  - { guest: Unknown }",
				"  - nobody-here",
			].join("\n"),
		);

		const headcount = await attendanceExports().headcount("p-1");
		expect(headcount).toEqual({ members: 0, guests: 2, total: 2 });
		const entries = await attendanceExports().attendanceAt("p-1");
		expect(entries.map((entry) => entry.person.personId)).toEqual([
			anna,
			anna,
			guest,
		]);
		expect(entries[1]).toMatchObject({
			displayName: "Anna Bauer",
			kind: "contact",
			from: "18:30",
			role: "chair",
		});
	});

	it("counts partial attendance at the time, and answers wasPresent", async () => {
		const anna = await createPerson({
			displayName: "Ben Keller",
			kind: "contact",
			handle: "ben",
		});
		await index(
			"p-2",
			["attendees:", `  - { person: ben, from: "18:30", until: "20:00" }`].join(
				"\n",
			),
		);
		expect(
			await attendanceExports().wasPresent("p-2", { personId: anna }, "18:00"),
		).toBe(false);
		expect(
			await attendanceExports().wasPresent("p-2", { personId: anna }, "19:00"),
		).toBe(true);
		expect(await attendanceExports().headcount("p-2", "19:59")).toEqual({
			members: 0,
			guests: 1,
			total: 1,
		});
		expect(await attendanceExports().headcount("p-2", "20:00")).toEqual({
			members: 0,
			guests: 0,
			total: 0,
		});
	});

	it("keeps two guests with the same name apart, and replaces a protocol's rows on every run", async () => {
		const first = await createPerson({
			displayName: "Max Mustermann",
			kind: "guest",
		});
		const second = await createPerson({
			displayName: "Max Mustermann",
			kind: "guest",
		});
		expect(first).not.toBe(second);
		await index(
			"p-3",
			`attendees:\n  - { guest: Max Mustermann, id: ${first} }\n  - { guest: Max Mustermann, id: ${second} }`,
		);
		expect((await attendanceExports().headcount("p-3")).total).toBe(2);
		await index(
			"p-3",
			`attendees:\n  - { guest: Max Mustermann, id: ${first} }`,
		);
		expect((await attendanceExports().headcount("p-3")).total).toBe(1);
	});

	it("reports the window and role only where the entry gives them, and skips a row whose person is gone", async () => {
		const max = await createPerson({ displayName: "Lena", kind: "guest" });
		await index(
			"p-5",
			`attendees:\n  - { guest: Lena, id: ${max}, until: "21:00" }\n  - { guest: Lena, id: ${max}, role: observer }`,
		);
		const entries = await attendanceExports().attendanceAt("p-5");
		expect(entries[0]).toEqual({
			person: { personId: max },
			displayName: "Lena",
			kind: "guest",
			until: "21:00",
		});
		expect(entries[1]).toEqual({
			person: { personId: max },
			displayName: "Lena",
			kind: "guest",
			role: "observer",
		});
		await host.db(ATTENDANCE).insert(attendance).values({
			protocolId: "p-5",
			position: 9,
			personId: "P-999999",
			displayName: "Gone",
		});
		expect(
			(await attendanceExports().attendanceAt("p-5")).map(
				(e) => e.person.personId,
			),
		).toEqual([max, max]);
	});

	it("counts nobody for a protocol without an attendees list", async () => {
		await index("p-4", "title: Nothing here");
		expect(await attendanceExports().headcount("p-4")).toEqual({
			members: 0,
			guests: 0,
			total: 0,
		});
	});
});

describe("the attendance manifest", () => {
	it("requires the people plugin and attaches the P namespace to the attendees list", async () => {
		const manifest = (await import("./manifest.ts")).default;
		expect(manifest.dependencies?.required).toEqual({
			"builtin:people": "^0.2.0",
		});
		expect(manifest.syntax?.identity).toMatchObject({
			namespace: "P",
			attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
		});
	});

	it("owns no ID through the manifest when the server handler answers", async () => {
		const manifest = (await import("./manifest.ts")).default;
		expect(
			await manifest.syntax?.identity?.assign({} as never),
		).toBeUndefined();
	});
});
