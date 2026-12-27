/*
 * What other plugins do with the attendance: record who came, and hear when the list or the quorum changed.
 */
import {
	definePlugin,
	defineServer,
	type PluginId,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { attendanceQuorum } from "./schema.ts";
import type { AttendanceExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

const ATTENDANCE = "builtin:attendance" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const EDITOR = { kind: "user", id: "u-editor" } as const;
const READER = { kind: "user", id: "u-reader" } as const;
const SYSTEM = { kind: "system" } as const;

/** What the listening plugin heard, in order. */
const heard: [string, unknown][] = [];
beforeEach(() => void heard.splice(0));

const message = (text: string) =>
	Object.assign(() => text, { key: text }) as never;
const listener = {
	manifest: definePlugin({
		id: "example:listener",
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: message("Listener"),
		description: message("Listener"),
		dependencies: { required: { "builtin:attendance": "*" } },
	}),
	server: defineServer({
		manifest: {},
		actions: {},
		setup: ({ hooks, protocols }) => {
			hooks.after(
				"builtin:attendance/attendance.changed",
				(payload) => void heard.push(["changed", payload]),
			);
			hooks.after(
				"builtin:attendance/quorum.changed",
				(payload) => void heard.push(["quorum", payload]),
			);
			return {
				textOf: (id: string) => protocols.readText(id, { version: "internal" }),
			};
		},
	}) as never,
};

const database = await useTestDatabase();
let host: TestHost;
let ids: { ada: string; ben: string; cleo: string };
const protocols: TestProtocol[] = [];

/** A protocol whose tree is always that of its current text, as the app gives it. */
function protocol(id: string, typeId: string, attendees = ""): TestProtocol {
	const made: TestProtocol = {
		id,
		typeId,
		date: "2026-03-02",
		status: "draft",
		publicText: "",
		internalText: `---\n${attendees}\n---\n`,
	};
	Object.defineProperty(made, "tree", {
		enumerable: true,
		get: () =>
			({
				type: "root",
				children: [
					{ type: "yaml", value: made.internalText.split("---\n")[1] },
				],
			}) as unknown as SyntaxRoot,
	});
	protocols.push(made);
	return made;
}

const exported = () => host.exportsOf(ATTENDANCE) as AttendanceExports;
async function fire(name: string, protocolId: string) {
	await host
		.db(ATTENDANCE)
		.transaction((tx) =>
			host.hooks.run(name as never, { protocolId } as never, { tx }),
		);
	await host.deliverEvents();
	return heard.splice(0);
}
const indexed = (protocolId: string) => fire("document.indexed", protocolId);

beforeAll(async () => {
	const people = {
		manifest: (await import("../people/manifest.ts")).default,
		server: (await import("../people/server.ts")).default as never,
		migrations: fileURLToPath(new URL("../people/drizzle", import.meta.url)),
	};
	const attendance = {
		manifest: (await import("./manifest.ts")).default,
		server: (await import("./server.ts")).default as never,
		migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
	};
	host = await createTestHost({
		plugins: [people, attendance, listener],
		database: databaseFromEnv(database.env),
		protocols,
		protocolAccess: { internal: ["u-editor"], edit: ["u-editor"] },
		types: [
			{ id: "board", name: "Board", shortName: "BM" },
			{ id: "club", name: "Club", shortName: "CL" },
		],
		users: ["ada", "ben", "cleo"].map((name) => ({
			id: `u-${name}`,
			name,
			email: `${name}@example.org`,
			locale: "en",
		})),
	});
	const run = async (name: string, input: Record<string, unknown>) =>
		(await host.db(PEOPLE).transaction((tx) =>
			host.action(PEOPLE, name)!.def.handler(input as never, {
				db: tx,
				actor: SYSTEM as never,
			}),
		)) as { value: { personId: string } };
	/** A member: a person with an account. */
	const create = async (name: string) => {
		const { value } = await run("createPerson", {
			displayName: name,
			handle: name,
			kind: "contact",
		});
		await run("linkPerson", { personId: value.personId, userId: `u-${name}` });
		return value.personId;
	};
	ids = {
		ada: await create("ada"),
		ben: await create("ben"),
		cleo: await create("cleo"),
	};
	await host
		.settingsOf(ATTENDANCE)!
		.type("board")
		.set({ quorum: { min: 2 } } as never, {} as never);
});
afterAll(() => host.close());

describe("recording who came", () => {
	it("is for those who may edit the protocol, and for the system", async () => {
		const meeting = protocol("p-write", "club");
		const { setPresent, setTimes, addGuest } = exported();
		const personId = ids.ada;
		await expect(
			host.as(EDITOR, () =>
				setPresent({ protocolId: meeting.id, personId, present: true }),
			),
		).resolves.toEqual({ changed: true });
		await host.as(SYSTEM, () =>
			setTimes({ protocolId: meeting.id, personId, from: "18:30" }),
		);
		const guest = await host.as(EDITOR, () =>
			addGuest({ protocolId: meeting.id, name: "Max", note: "From the city" }),
		);
		const { textOf } = host.exportsOf("example:listener" as PluginId) as {
			textOf(id: string): Promise<string | undefined>;
		};
		const text = await textOf(meeting.id);
		expect(text).toContain(
			`[{"person":"${personId}","from":"18:30"},{"guest":"Max","id":"${guest.personId}"}]`,
		);
		for (const write of [
			() => setPresent({ protocolId: meeting.id, personId, present: false }),
			() => setTimes({ protocolId: meeting.id, personId, from: null }),
			() => addGuest({ protocolId: meeting.id, name: "Mia" }),
		]) {
			await expect(host.as(READER, async () => write())).rejects.toThrow();
		}
		await expect(textOf(meeting.id)).resolves.toBe(text);
	});
});

describe("the events of the attendance", () => {
	it("name the people whose entries changed, once", async () => {
		const meeting = protocol("p-events", "club", "attendees: [ada, ben]");
		expect(await indexed(meeting.id)).toEqual([
			["changed", { protocolId: "p-events", personIds: [ids.ada, ids.ben] }],
		]);
		expect(await indexed(meeting.id)).toEqual([]);
		meeting.internalText =
			'---\nattendees: [{ person: ada, until: "20:00" }, ben, cleo]\n---\n';
		expect(await indexed(meeting.id)).toEqual([
			["changed", { protocolId: "p-events", personIds: [ids.ada, ids.cleo] }],
		]);
		meeting.internalText = "---\ntitle: Nobody\n---\n";
		expect(await indexed(meeting.id)).toEqual([
			[
				"changed",
				{ protocolId: "p-events", personIds: [ids.ada, ids.ben, ids.cleo] },
			],
		]);
	});

	it("say when the quorum of the meeting type is met, and when no longer", async () => {
		const meeting = protocol("p-quorum", "board", "attendees: [ada]");
		const quorum = async (attendees: string) => {
			meeting.internalText = `---\nattendees: ${attendees}\n---\n`;
			return (await indexed(meeting.id))
				.filter(([name]) => name === "quorum")
				.map(([, payload]) => payload);
		};
		const told = { protocolId: "p-quorum", typeId: "board" };
		expect(await quorum("[ada]")).toEqual([{ ...told, status: "not-met" }]);
		expect(await quorum("[ada, ben]")).toEqual([{ ...told, status: "met" }]);
		expect(await quorum("[ada, ben, cleo]")).toEqual([]);
		expect(await quorum("[]")).toEqual([{ ...told, status: "not-met" }]);
		// A deleted protocol leaves nothing behind.
		await fire("protocol.delete", "p-quorum");
		await expect(
			host.db(ATTENDANCE).select().from(attendanceQuorum),
		).resolves.toEqual([]);
	});

	describe("on the day of the meeting", () => {
		afterEach(() => vi.restoreAllMocks());

		it("judge the quorum by who is there now", async () => {
			vi.spyOn(Temporal.Now, "instant").mockReturnValue(
				Temporal.Instant.from("2026-03-02T19:15:00Z"),
			);
			protocol(
				"p-today",
				"board",
				'attendees: [{ person: ada, until: "10:00" }, ben]',
			);
			expect((await indexed("p-today"))[1]).toEqual([
				"quorum",
				{
					protocolId: "p-today",
					typeId: "board",
					status: "not-met",
					time: expect.stringMatching(/^\d\d:15$/),
				},
			]);
		});
	});

	it("say nothing about a quorum for a protocol that is gone", async () => {
		const meeting = protocol("p-gone", "board", "attendees: [ada, ben]");
		await indexed("p-gone");
		// The index run of a protocol that was deleted meanwhile.
		meeting.id = "p-other";
		expect(await indexed("p-gone")).toEqual([
			["changed", { protocolId: "p-gone", personIds: [ids.ada, ids.ben] }],
		]);
	});
});
