import { syntaxContributions } from "@tingbok/plugin-sdk";
import type { PluginId, SyntaxRoot } from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { attendance } from "./schema.ts";
import type { People } from "./service.ts";
import { rebuildProtocol, statisticsOf } from "./service.ts";
import type { AttendanceExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ATTENDANCE = "builtin:attendance" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const MANAGER = { kind: "user", id: "admin-1" } as const;

const database = await useTestDatabase();
let host: TestHost;

/** The protocols of the host; `index` adds the ones it writes rows for. */
const protocols: TestProtocol[] = [
	{ id: "p-proxies", typeId: "board", publicText: "", internalText: "" },
];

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
		protocols,
		users: [
			{
				id: "u-ada",
				name: "Ada Lovelace",
				email: "ada@example.org",
				locale: "en",
			},
			{ id: "u-ben", name: "Ben", email: "ben@example.org", locale: "en" },
			{ id: "u-cleo", name: "Cleo", email: "cleo@example.org", locale: "en" },
		],
	});
	return async () => host.close();
});

/** The people registry as the attendance plugin reaches it. */
const peopleAccess = () => host.exportsOf(PEOPLE) as People;
const attendanceExports = () => host.exportsOf(ATTENDANCE) as AttendanceExports;

/** Runs a people action as the admin would: its result, `{ ok, value }` or `{ ok: false, error }`. */
async function runPeople<T = unknown>(
	name: string,
	input: Record<string, unknown>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
	const action = host.action(PEOPLE, name)!;
	return (await host
		.db(PEOPLE)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor: MANAGER }),
		)) as never;
}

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
	if (!protocols.some(({ id }) => id === protocolId)) {
		protocols.push({ id: protocolId, publicText: "", internalText: "" });
	}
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

describe("weights and proxies in the rows", () => {
	it("keeps an entry's weight and the people it represents, and counts them at a time", async () => {
		const member = async (displayName: string, userId: string) => {
			const personId = await createPerson({ displayName, kind: "guest" });
			await runPeople("linkPerson", { personId, userId });
			return personId;
		};
		const ben = await member("Ben", "u-ben");
		const cleo = await member("Cleo", "u-cleo");
		const guest = await createPerson({ displayName: "Gil", kind: "guest" });
		const hal = await createPerson({ displayName: "Hal", kind: "guest" });
		await index(
			"p-proxies",
			[
				"attendees:",
				`  - { person: ${ben}, weight: 4, until: "20:00", proxyFor: [${cleo}, nobody, ${guest}] }`,
				`  - { guest: Gil, id: ${guest}, proxyFor: [${cleo}] }`,
				// Nobody this list names resolves, so the row keeps no proxies.
				`  - { guest: Hal, id: ${hal}, proxyFor: [nobody] }`,
			].join("\n"),
		);
		const rows = await host
			.db(ATTENDANCE)
			.select()
			.from(attendance)
			.where(eq(attendance.protocolId, "p-proxies"));
		expect(
			rows
				.sort((a, b) => a.position - b.position)
				.map((row) => [row.weight, row.proxyFor]),
		).toEqual([
			[4, [cleo, guest]],
			[null, [cleo]],
			[null, null],
		]);
		// The type sets no expected group, so no group weighs anyone: Ben 4, Cleo 1.
		await expect(attendanceExports().countAt("p-proxies")).resolves.toEqual({
			members: 2,
			weight: 5,
			represented: 1,
			guests: 2,
		});
		// After Ben left, the guest votes for Cleo.
		await expect(
			attendanceExports().countAt("p-proxies", "20:00"),
		).resolves.toEqual({ members: 1, weight: 1, represented: 1, guests: 2 });
		expect(ben).not.toBe(cleo);
	});
});

describe("the attendance manifest", () => {
	it("requires the people plugin and attaches the P namespace to the attendees list", async () => {
		const manifest = (await import("./manifest.ts")).default;
		expect(manifest.dependencies?.required).toEqual({
			"builtin:people": "^0.7.0",
		});
		expect(syntaxContributions(manifest)[0]?.identity).toMatchObject({
			namespace: "P",
			attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
		});
	});

	it("owns no ID through the manifest when the server handler answers", async () => {
		const manifest = (await import("./manifest.ts")).default;
		expect(
			await syntaxContributions(manifest)[0]?.identity?.assign({} as never),
		).toBeUndefined();
	});
});

describe("the registry's view of the list", () => {
	it("counts members in members, and guests and contacts in guests, by the kind the registry has now", async () => {
		const contact = await createPerson({
			displayName: "Cora",
			kind: "contact",
		});
		const guest = await createPerson({ displayName: "Dev", kind: "guest" });
		const linked = await createPerson({ displayName: "Ada", kind: "guest" });
		expect(
			await runPeople("linkPerson", { personId: linked, userId: "u-ada" }),
		).toEqual({ ok: true, value: null });
		await index(
			"p-kinds",
			`attendees:\n  - { guest: Cora, id: ${contact} }\n  - { guest: Dev, id: ${guest} }\n  - { guest: Ada, id: ${linked} }`,
		);
		expect(await attendanceExports().headcount("p-kinds")).toEqual({
			members: 1,
			guests: 2,
			total: 3,
		});
		expect(
			(await attendanceExports().attendanceAt("p-kinds")).map((e) => e.kind),
		).toEqual(["contact", "guest", "member"]);
	});

	it("counts an archived person's entry in the history, and keeps it resolvable", async () => {
		const bo = await createPerson({
			displayName: "Bo Retired",
			kind: "contact",
			handle: "bo-retired",
		});
		await index("p-archived-1", "attendees:\n  - bo-retired\n");
		expect(await runPeople("archivePerson", { personId: bo })).toEqual({
			ok: true,
			value: null,
		});
		await index("p-archived-2", "attendees:\n  - bo-retired\n");
		expect(await attendanceExports().headcount("p-archived-1")).toMatchObject({
			total: 1,
		});
		expect(await attendanceExports().headcount("p-archived-2")).toMatchObject({
			total: 1,
		});
		expect(
			await attendanceExports().wasPresent(
				"p-archived-2",
				{ personId: bo },
				"12:00",
			),
		).toBe(true);
	});

	it("exports neither email nor note, whatever the person carries", async () => {
		const dana = await createPerson({
			displayName: "Dana Private",
			kind: "contact",
			handle: "dana-private",
			email: "dana.private@example.org",
			note: "Secret note about Dana",
		});
		await index("p-private", "attendees:\n  - dana-private\n");
		const exported = JSON.stringify([
			await attendanceExports().attendanceAt("p-private"),
			await attendanceExports().headcount("p-private"),
			await attendanceExports().wasPresent("p-private", { personId: dana }),
		]);
		expect(exported).toContain("Dana Private");
		expect(exported).not.toContain("dana.private@example.org");
		expect(exported).not.toContain("Secret note");
	});

	it("aggregates a merged person's attendance under the root, and changes no document", async () => {
		const dan = await createPerson({ displayName: "Dan Old", kind: "guest" });
		const ben = await createPerson({ displayName: "Ben New", kind: "guest" });
		await index("p-merge-1", `attendees:\n  - { guest: Dan, id: ${dan} }`);
		await index("p-merge-2", `attendees:\n  - { guest: Ben, id: ${ben} }`);
		expect(
			await runPeople("mergePeople", { fromPersonId: dan, intoPersonId: ben }),
		).toEqual({ ok: true, value: { personId: ben } });

		// The document still names the merged person's id; the rows answer for the root.
		const stored = await host
			.db(ATTENDANCE)
			.select({ personId: attendance.personId })
			.from(attendance)
			.where(eq(attendance.protocolId, "p-merge-1"));
		expect(stored).toEqual([{ personId: dan }]);
		expect(
			(await attendanceExports().attendanceAt("p-merge-1"))[0]!.person.personId,
		).toBe(ben);

		const statistics = await statisticsOf(
			{
				db: () => host.db(ATTENDANCE),
				people: peopleAccess(),
				protocol: async (protocolId) =>
					protocolId === "p-merge-1"
						? { typeId: "type-merge", date: "2026-03-02" }
						: protocolId === "p-merge-2"
							? { typeId: "type-merge", date: "2026-03-09" }
							: undefined,
			},
			"type-merge",
			{},
		);
		expect(statistics).toEqual({
			protocols: 2,
			people: [
				{
					personId: ben,
					displayName: "Ben New",
					kind: "guest",
					attended: 2,
					rate: 1,
					firstAppearance: "2026-03-02",
				},
			],
		});
	});

	it("keeps two guests with the same name apart in the statistics", async () => {
		const first = await createPerson({
			displayName: "Eva Twin",
			kind: "guest",
		});
		const second = await createPerson({
			displayName: "Eva Twin",
			kind: "guest",
		});
		await index(
			"p-twins",
			`attendees:\n  - { guest: Eva Twin, id: ${first} }\n  - { guest: Eva Twin, id: ${second} }`,
		);
		const statistics = await statisticsOf(
			{
				db: () => host.db(ATTENDANCE),
				people: peopleAccess(),
				protocol: async (protocolId) =>
					protocolId === "p-twins"
						? { typeId: "type-twins", date: "2026-04-01" }
						: undefined,
			},
			"type-twins",
			{},
		);
		expect(statistics.people.map((line) => line.personId).sort()).toEqual(
			[first, second].sort(),
		);
		expect(statistics.people.every((line) => line.attended === 1)).toBe(true);
	});
});

describe("actions on the plugin's connection", () => {
	it("finishes several statistics calls at once on the two-connection pool", async () => {
		// The host runs each action in one transaction on the plugin's connection (`callAction`), and the
		// pool has two connections. A handler that queried the pool instead of its transaction would wait
		// for a second connection that the other calls hold, and none of them would finish.
		const action = host.action(ATTENDANCE, "statistics");
		if (action === undefined) throw new Error("no action statistics");
		// The earlier tests leave rows behind; without rows the statistics read only the table, so the
		// test needs no protocol reader (the testkit serves none here).
		await host.db(ATTENDANCE).delete(attendance);
		const inTransaction = (meetingType: string) =>
			host
				.db(ATTENDANCE)
				.transaction(async (tx) =>
					action.def.handler(
						{ meetingType } as never,
						{ db: tx, actor: MANAGER } as never,
					),
				);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stuck = new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new Error("the calls did not finish")),
				5000,
			);
		});
		try {
			await Promise.race([
				Promise.all([
					inTransaction("type-pool-a"),
					inTransaction("type-pool-b"),
					inTransaction("type-pool-c"),
				]),
				stuck,
			]);
		} finally {
			clearTimeout(timer);
		}
	});
});
