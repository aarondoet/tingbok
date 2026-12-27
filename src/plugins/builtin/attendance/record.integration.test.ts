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
import type { PeopleExports } from "../people/types.ts";
import type { AttendanceExports, VoterEligibility } from "./types.ts";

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
/** Who may vote, as the listening plugin says; set by each test. */
type Question = { personId: string; kind: string; motionId?: string };
let eligible: (question: Question) => VoterEligibility | undefined;
beforeEach(() => {
	heard.splice(0);
	eligible = () => undefined;
});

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
			hooks.resolve("builtin:attendance/voter.eligible", (question) =>
				eligible(question),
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
	const run = async (name: string, input: Record<string, unknown>) => {
		const answer: unknown = await host.db(PEOPLE).transaction(async (tx) =>
			host.action(PEOPLE, name)!.def.handler(input as never, {
				db: tx,
				actor: SYSTEM as never,
			}),
		);
		return answer as { value: { personId: string } };
	};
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

describe("the right to vote", () => {
	const people = (...personIds: string[]) =>
		personIds.map((personId) => ({ personId }));
	/** Ada votes for Cleo by proxy, Ben is there, and a guest. The club expects all three members. */
	const meeting = async (id: string) => {
		const guest = await (host.exportsOf(PEOPLE) as PeopleExports).createGuest({
			displayName: `Guest of ${id}`,
		});
		const { id: protocolId } = protocol(
			id,
			"club",
			`attendees: [{ person: ada, proxyFor: [cleo] }, { person: ben, until: "20:00" }, { guest: Gus, id: ${guest.personId} }]`,
		);
		await indexed(protocolId);
		return { protocolId, guest: guest.personId };
	};
	beforeAll(async () => {
		const run = (name: string, input: Record<string, unknown>) =>
			host.db(PEOPLE).transaction(async (tx) =>
				host.action(PEOPLE, name)!.def.handler(input as never, {
					db: tx,
					actor: SYSTEM as never,
				}),
			);
		await run("createGroup", { handle: "club", displayName: "Club" });
		const [group] = (await run("listGroups", {})) as { groupId: string }[];
		await run("setGroupMembers", {
			groupId: group!.groupId,
			members: [
				{ ...people(ids.ada)[0], weight: 3 },
				...people(ids.ben, ids.cleo),
			],
		});
		await host
			.settingsOf(ATTENDANCE)!
			.type("club")
			.set(
				{
					expectedGroup: group!.groupId,
					quorum: { num: 2, den: 3 },
				} as never,
				{} as never,
			);
	});

	it("is that of the members while no plugin says otherwise", async () => {
		const { protocolId } = await meeting("p-plain");
		await expect(
			exported().electorateNow(protocolId, [{}, { time: "20:00" }]),
		).resolves.toEqual([
			{
				recorded: true,
				count: { members: 3, weight: 5, represented: 1, guests: 1 },
				voters: [
					{
						person: { personId: ids.ada },
						member: true,
						heads: 2,
						weight: 4,
						represented: people(ids.cleo),
					},
					{
						person: { personId: ids.ben },
						member: true,
						heads: 1,
						weight: 1,
						represented: [],
					},
				],
				all: { members: 3, weight: 5 },
				decided: [],
			},
			expect.objectContaining({
				count: { members: 2, weight: 4, represented: 1, guests: 1 },
			}),
		]);
	});

	it("moves a person between the members and the guests in every count of the meeting", async () => {
		const { protocolId, guest } = await meeting("p-rights");
		eligible = ({ personId }) =>
			personId === ids.cleo || personId === ids.ben
				? { eligible: false }
				: personId === guest
					? { eligible: true }
					: undefined;
		// Ada and the guest vote; Ben counts as a guest, and Cleo, who is not there, no longer at all.
		const count = { members: 2, weight: 4, represented: 0, guests: 1 };
		const heads = { members: 2, guests: 1, total: 3 };
		const { headcount, headcountNow, countAt, countNow, votersNow } =
			exported();
		await expect(headcount(protocolId)).resolves.toEqual(heads);
		await expect(headcountNow(protocolId)).resolves.toEqual(heads);
		await expect(countAt(protocolId)).resolves.toEqual(count);
		await expect(countNow(protocolId)).resolves.toEqual(count);
		expect(
			(await votersNow(protocolId)).map(({ person }) => person.personId),
		).toEqual([ids.ada, guest]);
		const [electorate] = await exported().electorateNow(protocolId, [{}]);
		expect(electorate).toMatchObject({
			count,
			// The guest is no expected member.
			all: { members: 1, weight: 3 },
		});
		expect(electorate!.decided).toHaveLength(3);
		expect(electorate!.decided).toContainEqual({
			person: { personId: guest },
			eligible: true,
		});
		// The directory's kinds stay.
		expect(
			(await exported().attendanceAt(protocolId)).map(({ kind }) => kind),
		).toEqual(["member", "member", "guest"]);
	});

	it("leaves nobody expected when all are excluded", async () => {
		const { protocolId } = await meeting("p-none");
		eligible = () => ({ eligible: false });
		const [electorate] = await exported().electorateNow(protocolId, [{}]);
		expect(electorate).toMatchObject({ recorded: true, voters: [] });
		expect(electorate).not.toHaveProperty("all");
	});

	it("is asked for once per person and motion, and can end with one motion", async () => {
		const { protocolId } = await meeting("p-motions");
		const questions: Question[] = [];
		eligible = (question) => {
			questions.push(question);
			return question.motionId === "M-2" && question.personId === ids.ben
				? { eligible: false }
				: undefined;
		};
		const reached = await exported().electorateNow(protocolId, [
			{},
			{ motionId: "M-1" },
			{ motionId: "M-2" },
			{ motionId: "M-2", time: "19:00" },
		]);
		expect(reached.map(({ count }) => count.members)).toEqual([3, 3, 2, 2]);
		expect(reached.map(({ all }) => all?.members)).toEqual([3, 3, 2, 2]);
		// Four people, for the meeting and two motions.
		expect(questions).toHaveLength(12);
		expect(questions).toContainEqual({
			protocolId,
			typeId: "club",
			personId: ids.ben,
			kind: "member",
			motionId: "M-2",
		});
	});

	it("counts for the quorum", async () => {
		const { protocolId } = await meeting("p-right-quorum");
		expect(protocols.at(-1)!.id).toBe(protocolId);
		// Only Ben may vote, and he left at 20:00: he was there, so the whole meeting is quorate.
		eligible = ({ personId }) => ({ eligible: personId === ids.ben });
		protocols.at(-1)!.internalText = "---\nattendees: [ada]\n---\n";
		expect(await indexed(protocolId)).toContainEqual([
			"quorum",
			{ protocolId, typeId: "club", status: "not-met" },
		]);
	});

	it("shows in the panel where it differs from the directory, with the reason", async () => {
		const { protocolId, guest } = await meeting("p-panel");
		eligible = ({ personId, kind }) =>
			personId === ids.cleo
				? { eligible: false, reason: message("The fee is not paid") }
				: personId === ids.ben
					? { eligible: false }
					: { eligible: kind === "member" || personId === guest };
		const view = (await host.db(ATTENDANCE).transaction(async (tx) =>
			host
				.action(ATTENDANCE, "listAttendance")!
				.def.handler({ protocolId } as never, {
					db: tx,
					actor: EDITOR as never,
				}),
		)) as {
			entries: { personId: string; vote?: unknown; proxyFor?: unknown }[];
			expected: { personId: string; vote?: unknown }[];
		};
		const unpaid = { eligible: false, reason: "The fee is not paid" };
		const [ada, ben, gus] = view.entries;
		expect(ada).not.toHaveProperty("vote");
		expect(ada!.proxyFor).toEqual([
			{ personId: ids.cleo, displayName: "cleo", vote: unpaid },
		]);
		expect(ben!.vote).toEqual({ eligible: false });
		expect(gus!.vote).toEqual({ eligible: true });
		expect(
			Object.fromEntries(
				view.expected.map(({ personId, vote }) => [personId, vote]),
			),
		).toEqual({
			[ids.ada]: undefined,
			[ids.ben]: { eligible: false },
			[ids.cleo]: unpaid,
		});
	});
});
