import type { AttendanceExports } from "./types.ts";
import type { PluginId } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it, vi } from "vitest";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

// The entry only passes the manifest through for its `ctx.env` types; the manifest has its own tests.
vi.mock("./manifest.ts", () => ({ default: {} }));

type Action = {
	permission: string;
	protocol?: string;
	meetingType?: string;
	handler: (input: unknown, c: unknown) => Promise<unknown>;
};

/** A fake server context that records what the entry registers. */
function fakeContext() {
	const handlers: Record<string, (payload: never) => Promise<unknown>> = {};
	const claims: Record<string, (payload: never) => Promise<unknown>> = {};
	const actions: Record<string, Action> = {};
	let assign: ((request: unknown) => Promise<unknown>) | undefined;
	const people = {
		getPerson: vi.fn(async () => undefined),
		resolveHandle: vi.fn(async () => undefined),
		createGuest: vi.fn(async () => ({ personId: "P-77" })),
		listPeople: vi.fn(async () => []),
		memberWeights: vi.fn(
			async () => [] as { personId: string; weight: number }[],
		),
	};
	const ctx = {
		id: "builtin:attendance" as PluginId,
		actions: {
			define: (name: string, def: Action) => {
				actions[name] = def;
			},
		},
		plugins: {
			get: (id: PluginId) =>
				id === ("builtin:people" as PluginId) ? people : undefined,
		},
		identity: {
			assign: (handler: (request: unknown) => Promise<unknown>) => {
				assign = handler;
			},
		},
		hooks: {
			after: (name: string, handler: (payload: never) => Promise<unknown>) => {
				handlers[name] = handler;
			},
			collect: (
				name: string,
				handler: (payload: never) => Promise<unknown>,
			) => {
				claims[name] = handler;
			},
			// No other plugin decides who may vote.
			defineHook: (name: string) => name,
			run: vi.fn(async () => undefined),
		},
		events: { define: () => ({ emit: vi.fn() }) },
		settings: {
			type: vi.fn(() => ({ get: async () => ({}) as Record<string, unknown> })),
		},
		protocols: {
			readTree: vi.fn(async () => undefined) as never,
			get: vi.fn(async () => undefined) as never,
			editFrontMatter: vi.fn(async () => ({ changed: true })),
		},
		time: { getTimezone: vi.fn(async () => "Europe/Berlin") },
		access: { canReadInternal: vi.fn(async () => true) },
		asSystem: async (fn: () => Promise<unknown>) => fn(),
		// The dataset has an integration test of its own.
		datasets: { register: vi.fn() },
		types: {
			readable: vi.fn(
				async () =>
					[{ id: "board", name: "Board", shortName: "bd" }] as {
						id: string;
						name: string;
						shortName: string;
					}[],
			),
		},
		db: {
			// The transaction runs its callback on a transaction handle, as the rebuild needs.
			transaction: vi.fn(async (run: (tx: unknown) => unknown) =>
				run({
					execute: vi.fn(async () => undefined),
					delete: vi.fn(() => ({
						where: vi.fn(() => ({ returning: vi.fn(async () => []) })),
					})),
					insert: vi.fn(() => ({ values: vi.fn(async () => undefined) })),
				}),
			),
		},
	};
	return {
		ctx,
		handlers,
		claims,
		people,
		actions,
		assign: () => assign!,
	};
}

/** Loads the entry and runs its setup on the fake context. */
async function setup(ctx: unknown) {
	const { default: server } = await import("./server.ts");
	return (server as unknown as { setup: (c: unknown) => unknown }).setup(ctx);
}

const USER = { kind: "user", id: "u1" };

describe("the attendance server entry", () => {
	it("rebuilds on indexing and forgets a deleted protocol's rows", async () => {
		const { ctx, handlers } = fakeContext();
		await setup(ctx);

		await handlers["document.indexed"]!({ protocolId: "p-1" } as never);
		expect(ctx.protocols.readTree).toHaveBeenCalledWith("p-1", {
			version: "internal",
		});
		await handlers["protocol.delete"]!({ protocolId: "p-1" } as never);
		expect(ctx.db.transaction).toHaveBeenCalledTimes(2);
	});

	it("refuses to run its people access while the people plugin is not running", async () => {
		const { ctx, handlers } = fakeContext();
		ctx.plugins.get = () => undefined;
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [{ type: "yaml", value: "attendees:\n  - anna" }],
		})) as never;
		await setup(ctx);
		await expect(
			handlers["document.indexed"]!({ protocolId: "p-1" } as never),
		).rejects.toThrow("builtin:people is not running");
	});

	it("declares its actions with the permission of the protocol or the type they name", async () => {
		const { ctx, actions } = fakeContext();
		await setup(ctx);
		for (const name of ["setPresent", "setTimes", "addGuest"]) {
			expect(actions[name]).toMatchObject({
				permission: "core:protocol.edit",
				protocol: "protocolId",
			});
		}
		expect(actions.listAttendance).toMatchObject({
			permission: "core:protocol.read-internal",
			protocol: "protocolId",
		});
		expect(actions.statistics).toMatchObject({
			permission: "core:protocol.read-internal",
			meetingType: "meetingType",
		});
	});

	it("reads a meeting type's statistics from the rows and the dates of its protocols", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		Object.assign(ctx.db, {
			select: vi.fn(() => ({
				from: async () => [
					{ protocolId: "p-1", personId: "P-1" },
					{ protocolId: "p-2", personId: "P-1" },
				],
			})),
		});
		ctx.protocols.get = vi.fn(async (id: string) =>
			id === "p-1" ? { typeId: "T", date: "2026-01-05" } : undefined,
		) as never;
		people.getPerson = vi.fn(async () => ({
			personId: "P-1",
			displayName: "Anna",
			kind: "member",
		})) as never;

		expect(
			await actions.statistics!.handler(
				{ meetingType: "T", from: "2026-01-01", to: "2026-12-31" } as never,
				{ db: ctx.db } as never,
			),
		).toEqual({
			protocols: 1,
			people: [
				{
					personId: "P-1",
					displayName: "Anna",
					kind: "member",
					attended: 1,
					rate: 1,
					firstAppearance: "2026-01-05",
				},
			],
		});
	});

	it("reads a meeting type's statistics over all dates when no period is given", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		Object.assign(ctx.db, {
			select: vi.fn(() => ({
				from: async () => [{ protocolId: "p-1", personId: "P-1" }],
			})),
		});
		ctx.protocols.get = vi.fn(async () => ({
			typeId: "T",
			date: "2026-01-05",
		})) as never;
		people.getPerson = vi.fn(async () => ({
			personId: "P-1",
			displayName: "Anna",
			kind: "member",
		})) as never;
		const result = await actions.statistics!.handler(
			{ meetingType: "T" } as never,
			{ db: ctx.db } as never,
		);
		expect(result).toMatchObject({ protocols: 1, people: [{ attended: 1 }] });
	});

	it("refuses a person the registry does not know, and writes nothing", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		people.getPerson = vi.fn(async () => undefined) as never;
		await expect(
			actions.setPresent!.handler(
				{ protocolId: "p-1", personId: "P-404", present: true },
				{ db: {}, actor: USER },
			),
		).rejects.toThrow("No person P-404 in the people registry");
		expect(ctx.protocols.editFrontMatter).not.toHaveBeenCalled();
	});

	it("ticks a person through the protocol's structured edit, as the caller", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		people.getPerson = vi.fn(async () => ({
			personId: "P-3",
			displayName: "Bo",
			kind: "member",
		})) as never;
		const tick = actions.setPresent!;
		await expect(
			tick.handler(
				{ protocolId: "p-1", personId: "P-3", present: true },
				{ db: {}, actor: USER },
			),
		).resolves.toEqual({ changed: true });
		expect(ctx.protocols.editFrontMatter).toHaveBeenCalledWith({
			protocolId: "p-1",
			key: "attendees",
			change: expect.any(Function),
		});
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: { calls: [{ change: (current: unknown) => unknown }][] };
		};
		expect(writes.mock.calls[0]![0]!.change(undefined)).toEqual([
			{ person: "P-3" },
		]);
	});

	it("sets the times of a listed person, clearing one that is null", async () => {
		const { ctx, actions } = fakeContext();
		await setup(ctx);
		await actions.setTimes!.handler(
			{ protocolId: "p-1", personId: "P-3", from: "18:30", until: null },
			{ db: {}, actor: USER },
		);
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: { calls: [{ change: (current: unknown) => unknown }][] };
		};
		expect(
			writes.mock.calls[0]![0]!.change([{ person: "P-3", until: "20:00" }]),
		).toEqual([{ person: "P-3", from: "18:30" }]);
	});

	it("adds a guest in two writes around the person's creation, so a refusal creates nobody", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		await expect(
			actions.addGuest!.handler(
				{ protocolId: "p-1", name: "Max", note: "from the club" },
				{ db: {}, actor: USER },
			),
		).resolves.toEqual({ personId: "P-77", changed: true });
		expect(people.createGuest).toHaveBeenCalledWith({
			displayName: "Max",
			note: "from the club",
		});
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: {
				calls: [{ change: (current: unknown) => unknown; actor: unknown }][];
				invocationCallOrder: number[];
			};
		};
		expect(writes.mock.calls).toHaveLength(2);
		expect(writes.mock.invocationCallOrder[0]!).toBeLessThan(
			people.createGuest.mock.invocationCallOrder[0]!,
		);
		expect(writes.mock.calls[0]![0]!.change(undefined)).toEqual([
			{ guest: "Max" },
		]);
		expect(writes.mock.calls[1]![0]!.change([{ guest: "Max" }])).toEqual([
			{ guest: "Max", id: "P-77" },
		]);
	});

	it("omits the note of a guest that has none", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		await actions.addGuest!.handler(
			{ protocolId: "p-1", name: "Max" },
			{ db: {}, actor: USER },
		);
		expect(people.createGuest).toHaveBeenCalledWith({ displayName: "Max" });
	});

	it("lists the attendees from the source and the active members of the expected group", async () => {
		const { ctx, actions, people } = fakeContext();
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [
				{
					type: "yaml",
					value:
						"attendees:\n  - anna\n  - guest: Max\n    id: P-7\n    from: '18:00'",
				},
			],
		})) as never;
		ctx.protocols.get = vi.fn(async () => ({
			typeId: "board",
			date: Temporal.PlainDate.from("2026-01-05"),
		})) as never;
		ctx.settings.type = vi.fn(() => ({
			get: async () => ({ expectedGroup: "G-1" }),
		}));
		people.resolveHandle = vi.fn(async (handle: string) =>
			handle === "anna"
				? ({
						type: "person",
						personId: "P-1",
						displayName: "Anna",
						kind: "member",
					} as never)
				: undefined,
		) as never;
		people.getPerson = vi.fn(async ({ personId }: { personId: string }) =>
			personId === "P-7"
				? ({ personId, displayName: "Max", kind: "guest" } as never)
				: undefined,
		) as never;
		people.listPeople = vi.fn(async () => [
			{ personId: "P-1", displayName: "Anna", kind: "member" },
			{ personId: "P-2", displayName: "Bea", kind: "member" },
		]) as never;
		await setup(ctx);
		const result = await actions.listAttendance!.handler(
			{ protocolId: "p-1" },
			{ db: {}, actor: USER },
		);
		expect(result).toEqual({
			entries: [
				{ personId: "P-1", displayName: "Anna", kind: "member" },
				{ personId: "P-7", displayName: "Max", kind: "guest", from: "18:00" },
			],
			expected: [
				{ personId: "P-1", displayName: "Anna", kind: "member", present: true },
				{ personId: "P-2", displayName: "Bea", kind: "member", present: false },
			],
		});
		expect(people.listPeople).toHaveBeenCalledWith({ groupId: "G-1" });
	});

	it("lists the times and the role an attendee entry gives, and nothing it leaves out", async () => {
		const { ctx, actions, people } = fakeContext();
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [
				{
					type: "yaml",
					value:
						'attendees:\n  - { person: anna, from: "09:00", until: "10:00", role: chair }\n  - bea',
				},
			],
		})) as never;
		people.resolveHandle = vi.fn(async (handle: string) => ({
			type: "person",
			personId: handle === "anna" ? "P-1" : "P-2",
			displayName: handle === "anna" ? "Anna" : "Bea",
			kind: "member",
		})) as never;
		await setup(ctx);
		const result = await actions.listAttendance!.handler(
			{ protocolId: "p-1" },
			{ db: {}, actor: USER },
		);
		expect(result).toEqual({
			entries: [
				{
					personId: "P-1",
					displayName: "Anna",
					kind: "member",
					from: "09:00",
					until: "10:00",
					role: "chair",
				},
				{ personId: "P-2", displayName: "Bea", kind: "member" },
			],
			expected: [],
		});
	});

	it("sets the arrival alone, leaving the departure as it is", async () => {
		const { ctx, actions } = fakeContext();
		await setup(ctx);
		await actions.setTimes!.handler(
			{ protocolId: "p-1", personId: "P-3", from: "18:30" },
			{ db: {}, actor: USER },
		);
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: { calls: [{ change: (current: unknown) => unknown }][] };
		};
		expect(
			writes.mock.calls[0]![0]!.change([{ person: "P-3", until: "20:00" }]),
		).toEqual([{ person: "P-3", from: "18:30", until: "20:00" }]);
	});

	it("sets the departure alone, leaving the arrival as it is", async () => {
		const { ctx, actions } = fakeContext();
		await setup(ctx);
		await actions.setTimes!.handler(
			{ protocolId: "p-1", personId: "P-3", until: "20:00" },
			{ db: {}, actor: USER },
		);
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: { calls: [{ change: (current: unknown) => unknown }][] };
		};
		expect(
			writes.mock.calls[0]![0]!.change([{ person: "P-3", from: "18:30" }]),
		).toEqual([{ person: "P-3", from: "18:30", until: "20:00" }]);
	});

	it("lists no expected members for a type whose group setting is empty", async () => {
		const { ctx, actions, people } = fakeContext();
		ctx.protocols.get = vi.fn(async () => ({
			typeId: "board",
			date: Temporal.PlainDate.from("2026-01-05"),
		})) as never;
		ctx.settings.type = vi.fn(() => ({
			get: async () => ({ expectedGroup: "" }),
		}));
		await setup(ctx);
		await expect(
			actions.listAttendance!.handler(
				{ protocolId: "p-1" },
				{ db: {}, actor: USER },
			),
		).resolves.toEqual({ entries: [], expected: [] });
		expect(people.listPeople).not.toHaveBeenCalled();
	});

	it("exports the number of members the type expects", async () => {
		const { ctx, people } = fakeContext();
		let expectedGroup = "G-1";
		ctx.settings.type = vi.fn(() => ({ get: async () => ({ expectedGroup }) }));
		people.listPeople = vi.fn(async () => [
			{ personId: "P-1", displayName: "Anna", kind: "member" },
			{ personId: "P-2", displayName: "Gus", kind: "guest" },
		]) as never;
		const exported = (await setup(ctx)) as unknown as AttendanceExports;
		await expect(exported.expectedMembers("board")).resolves.toBe(1);
		expectedGroup = "";
		await expect(exported.expectedMembers("board")).resolves.toBeUndefined();
	});

	it("lists no expected members while no group is set, or the type is unknown", async () => {
		const { ctx, actions, people } = fakeContext();
		await setup(ctx);
		await expect(
			actions.listAttendance!.handler(
				{ protocolId: "p-1" },
				{ db: {}, actor: USER },
			),
		).resolves.toEqual({ entries: [], expected: [] });
		expect(people.listPeople).not.toHaveBeenCalled();
		ctx.protocols.get = vi.fn(async () => undefined) as never;
		await expect(
			actions.listAttendance!.handler(
				{ protocolId: "p-1" },
				{ db: {}, actor: USER },
			),
		).resolves.toEqual({ entries: [], expected: [] });
	});

	it("counts the head count of the protocol's current text", async () => {
		const { ctx, people } = fakeContext();
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [{ type: "yaml", value: "attendees:\n  - anna\n  - gus" }],
		})) as never;
		people.resolveHandle = vi.fn(async (handle: string) => ({
			type: "person",
			personId: handle === "anna" ? "P-1" : "P-2",
			displayName: handle,
			kind: handle === "anna" ? "member" : "guest",
		})) as never;
		const exported = (await setup(ctx)) as unknown as AttendanceExports;
		await expect(exported.headcountNow("p-1")).resolves.toEqual({
			members: 1,
			guests: 1,
			total: 2,
		});
	});

	it("ranks the attendees of the protocol first in the mention suggestions, filtered by the query", async () => {
		const { ctx, claims, people } = fakeContext();
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [{ type: "yaml", value: "attendees:\n  - anna\n  - bea" }],
		})) as never;
		people.resolveHandle = vi.fn(async (handle: string) => ({
			type: "person",
			personId: handle === "anna" ? "P-1" : "P-2",
			displayName: handle === "anna" ? "Anna" : "Bea",
			kind: "member",
		})) as never;
		await setup(ctx);
		const suggest = claims["mention.suggest"]!;
		await expect(
			suggest({ protocolId: "p-1", query: "" } as never),
		).resolves.toEqual([
			{
				tier: "protocol",
				kind: "person",
				id: "P-1",
				label: "Anna",
				pluginId: "builtin:attendance",
			},
			{
				tier: "protocol",
				kind: "person",
				id: "P-2",
				label: "Bea",
				pluginId: "builtin:attendance",
			},
		]);
		await expect(
			suggest({ protocolId: "p-1", query: " AN " } as never),
		).resolves.toEqual([
			{
				tier: "protocol",
				kind: "person",
				id: "P-1",
				label: "Anna",
				pluginId: "builtin:attendance",
			},
		]);
	});
});

describe("the people expected at the meetings of a type", () => {
	/** The entry with the types "board" (group G-1), "team" (G-2) and "open" (none), and the events it emits. */
	async function withGroups() {
		const fake = fakeContext();
		const { ctx } = fake;
		const emitted: unknown[] = [];
		ctx.events.define = (() => ({
			emit: vi.fn(async (_tx: unknown, payload: unknown) => {
				emitted.push(payload);
			}),
		})) as never;
		ctx.types.readable = vi.fn(async () =>
			["board", "team", "open"].map((id) => ({ id, name: id, shortName: id })),
		);
		const groups: Record<string, string> = { board: "G-1", team: "G-2" };
		ctx.settings.type = vi.fn(((id: string) => ({
			get: async () => ({ expectedGroup: groups[id] ?? "" }),
		})) as never);
		const exported = (await setup(ctx)) as AttendanceExports;
		return { ...fake, emitted, exported };
	}

	it("are exported by name, to those who may read the type", async () => {
		const { people, exported, ctx } = await withGroups();
		people.listPeople = vi.fn(async () => [
			{ personId: "P-1", displayName: "Anna", kind: "member", handle: "anna" },
		]) as never;
		await expect(exported.expectedPeople("board")).resolves.toEqual([
			{ personId: "P-1", displayName: "Anna", kind: "member" },
		]);
		await expect(exported.expectedPeople("open")).resolves.toEqual([]);
		ctx.types.readable = vi.fn(async () => []);
		await expect(exported.expectedPeople("board")).resolves.toEqual([]);
	});

	it("are said to have changed for the types whose group changed", async () => {
		const { handlers, emitted } = await withGroups();
		for (const point of [
			"people-group.changed",
			"people-group.archived",
			"membership.added",
			"membership.removed",
		]) {
			emitted.length = 0;
			await handlers[`builtin:people/${point}`]!({ groupId: "G-2" } as never);
			expect(emitted, point).toEqual([{ typeId: "team" }]);
		}
	});

	it("are said to have changed for every type with a group when a person is archived or restored", async () => {
		const { handlers, emitted } = await withGroups();
		for (const point of ["person.archived", "person.restored"]) {
			emitted.length = 0;
			await handlers[`builtin:people/${point}`]!({ personId: "P-1" } as never);
			expect(emitted, point).toEqual([{ typeId: "board" }, { typeId: "team" }]);
		}
	});

	it("are said to have changed when the type names another group, and for no other setting", async () => {
		const { handlers, emitted } = await withGroups();
		const change = {
			pluginId: "builtin:attendance",
			scope: "meetingType",
			scopeId: "open",
			changed: ["expectedGroup"],
		};
		for (const other of [
			{ ...change, pluginId: "builtin:mail" },
			{ ...change, scope: "global", scopeId: undefined },
			{ ...change, changed: ["quorum"] },
		]) {
			await handlers["settings.changed"]!(other as never);
		}
		expect(emitted).toEqual([]);
		await handlers["settings.changed"]!(change as never);
		expect(emitted).toEqual([{ typeId: "open" }]);
	});

	it("are listed with their answer to the invitation when they have one", async () => {
		const { ctx, people, actions } = await withGroups();
		ctx.protocols.get = vi.fn(async () => ({
			typeId: "board",
			date: Temporal.PlainDate.from("2026-01-05"),
		})) as never;
		people.listPeople = vi.fn(async () =>
			["P-1", "P-2", "P-3"].map((personId) => ({
				personId,
				displayName: personId,
				kind: "member",
			})),
		) as never;
		ctx.plugins.get = ((id: string) =>
			id === "builtin:people"
				? people
				: {
						repliesOf: async () => [
							{ personId: "P-1", reply: "declined" },
							{ personId: "P-2" },
						],
					}) as never;
		const { expected } = (await actions.listAttendance!.handler(
			{ protocolId: "p-1" },
			{ db: {}, actor: USER },
		)) as { expected: { personId: string; invitation?: string }[] };
		expect(
			expected.map(({ personId, invitation }) => [personId, invitation]),
		).toEqual([
			["P-1", "declined"],
			["P-2", "none"],
			["P-3", undefined],
		]);
	});
});

describe("the types action", () => {
	it("lists the meeting types the caller may read, behind the statistics permission", async () => {
		const fake = fakeContext();
		const found = [{ id: "t-1", name: "Board", shortName: "bd" }];
		fake.ctx.types.readable.mockResolvedValueOnce(found);
		await setup(fake.ctx);
		const action = fake.actions.types!;
		expect(action.permission).toBe("builtin:attendance.statistics");
		expect(action.protocol).toBeUndefined();
		expect(action.meetingType).toBeUndefined();
		await expect(
			action.handler({}, { actor: { kind: "user", id: "u-1" } }),
		).resolves.toEqual(found);
		expect(fake.ctx.types.readable).toHaveBeenCalledOnce();
	});
});

describe("weights, proxies and the quorum", () => {
	/** A protocol of type "board" on 2027-03-28 with weights, a proxy and a late arrival. */
	function weighted() {
		const fake = fakeContext();
		const { ctx, people } = fake;
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [
				{
					type: "yaml",
					value: [
						"attendees:",
						"  - person: anna",
						"    weight: 5",
						"    proxyFor: [carl, nobody]",
						"  - person: bea",
						"    from: '19:00'",
						"  - guest: Gus",
						"    id: P-7",
					].join("\n"),
				},
			],
		})) as never;
		ctx.protocols.get = vi.fn(async () => ({
			typeId: "board",
			date: Temporal.PlainDate.from("2027-03-28"),
		})) as never;
		const registry: Record<string, { displayName: string; kind: string }> = {
			"P-1": { displayName: "Anna", kind: "member" },
			"P-2": { displayName: "Bea", kind: "member" },
			"P-3": { displayName: "Carl", kind: "member" },
			"P-7": { displayName: "Gus", kind: "guest" },
		};
		const handles: Record<string, string> = {
			anna: "P-1",
			bea: "P-2",
			carl: "P-3",
		};
		people.resolveHandle = vi.fn(async (handle: string) =>
			handles[handle] === undefined
				? undefined
				: {
						type: "person",
						personId: handles[handle],
						...registry[handles[handle]!],
					},
		) as never;
		people.getPerson = vi.fn(async ({ personId }: { personId: string }) =>
			registry[personId] === undefined
				? undefined
				: { personId, ...registry[personId] },
		) as never;
		people.listPeople = vi.fn(async () =>
			["P-1", "P-2", "P-3", "P-4", "P-7"].map((personId) => ({
				personId,
				displayName: personId,
				kind: personId === "P-7" ? "guest" : "member",
			})),
		) as never;
		people.memberWeights = vi.fn(async () => [
			{ personId: "P-2", weight: 2 },
			{ personId: "P-3", weight: 3 },
			{ personId: "P-4", weight: 10 },
		]);
		let settings: Record<string, unknown> = {
			expectedGroup: "G-1",
			quorum: { num: 1, den: 2, strict: true },
		};
		ctx.settings.type = vi.fn(() => ({ get: async () => settings }));
		return {
			...fake,
			settingsAre: (next: Record<string, unknown>) => {
				settings = next;
			},
		};
	}

	it("declares the count action with the internal read of the protocol it names", async () => {
		const { ctx, actions } = weighted();
		await setup(ctx);
		expect(actions.count).toMatchObject({
			permission: "core:protocol.read-internal",
			protocol: "protocolId",
		});
	});

	it("counts heads and weight at a time with proxies, and checks the type's quorum", async () => {
		const { ctx, actions, settingsAre } = weighted();
		await setup(ctx);
		const count = (time?: string) =>
			actions.count!.handler(
				{ protocolId: "p-1", ...(time === undefined ? {} : { time }) },
				{ db: {}, actor: USER },
			);
		// Anna (5) and Carl by proxy (3); Bea arrives at 19:00. All members: 4 heads, 1 + 2 + 3 + 10.
		await expect(count("18:00")).resolves.toEqual({
			count: { members: 2, weight: 8, represented: 1, guests: 1 },
			all: { members: 4, weight: 16 },
			quorum: { fraction: { num: 1, den: 2, strict: true } },
			state: { status: "not-met", heads: 3 },
		});
		await expect(count()).resolves.toMatchObject({
			count: { members: 3, weight: 10 },
			state: { status: "met", heads: 3 },
		});
		settingsAre({
			expectedGroup: "G-1",
			quorum: { num: 1, den: 2, weighted: true },
		});
		await expect(count("19:00")).resolves.toMatchObject({
			state: { status: "met", weight: 8 },
		});
		settingsAre({});
		await expect(count()).resolves.toEqual({
			count: { members: 3, weight: 7, represented: 1, guests: 1 },
			all: {},
		});
	});

	it("counts with weight 1 for a protocol that no longer exists", async () => {
		const { ctx, actions } = weighted();
		ctx.protocols.get = vi.fn(async () => undefined) as never;
		await setup(ctx);
		await expect(
			actions.count!.handler({ protocolId: "p-1" }, { db: {}, actor: USER }),
		).resolves.toEqual({
			count: { members: 3, weight: 7, represented: 1, guests: 1 },
			all: {},
		});
	});

	it("lists an entry's weight and proxies, and the time of day while the meeting's date is today", async () => {
		const { ctx, actions } = weighted();
		await setup(ctx);
		const now = vi
			.spyOn(Temporal.Now, "instant")
			.mockReturnValue(Temporal.Instant.from("2027-03-28T17:05:00Z"));
		try {
			const listed = (await actions.listAttendance!.handler(
				{ protocolId: "p-1" },
				{ db: {}, actor: USER },
			)) as { now?: string; entries: unknown[] };
			expect(listed.now).toBe("19:05");
			expect(listed.entries[0]).toEqual({
				personId: "P-1",
				displayName: "Anna",
				kind: "member",
				weight: 5,
				proxyFor: [{ personId: "P-3", displayName: "Carl" }],
			});
			expect(ctx.time.getTimezone).toHaveBeenCalledWith({
				protocolId: "p-1",
				typeId: "board",
			});
			now.mockReturnValue(Temporal.Instant.from("2027-03-29T17:05:00Z"));
			expect(
				(
					(await actions.listAttendance!.handler(
						{ protocolId: "p-1" },
						{ db: {}, actor: USER },
					)) as { now?: string }
				).now,
			).toBeUndefined();
		} finally {
			now.mockRestore();
		}
	});

	it("exports the counts and voters of the current text, the members' weight and the quorum", async () => {
		const { ctx, settingsAre } = weighted();
		const exported = (await setup(ctx)) as unknown as AttendanceExports;
		await expect(exported.countNow("p-1", "18:00")).resolves.toEqual({
			members: 2,
			weight: 8,
			represented: 1,
			guests: 1,
		});
		await expect(exported.votersNow("p-1")).resolves.toEqual([
			{
				person: { personId: "P-1" },
				member: true,
				heads: 2,
				weight: 8,
				represented: [{ personId: "P-3" }],
			},
			{
				person: { personId: "P-2" },
				member: true,
				heads: 1,
				weight: 2,
				represented: [],
			},
		]);
		await expect(exported.expectedWeight("board")).resolves.toBe(16);
		await expect(exported.quorumOf("board")).resolves.toEqual({
			fraction: { num: 1, den: 2, strict: true },
		});
		settingsAre({});
		await expect(exported.expectedWeight("board")).resolves.toBeUndefined();
		await expect(exported.quorumOf("board")).resolves.toBeUndefined();
	});

	it("exports the counts at a time from the rows, in their order", async () => {
		const { ctx } = weighted();
		Object.assign(ctx.db, {
			select: vi.fn(() => ({
				from: () => ({
					where: async () => [
						{
							position: 1,
							personId: "P-2",
							fromTime: "19:00",
							untilTime: null,
							role: null,
							weight: null,
							proxyFor: null,
						},
						{
							position: 0,
							personId: "P-1",
							fromTime: null,
							untilTime: null,
							role: null,
							weight: 5,
							proxyFor: ["P-3", "P-404"],
						},
					],
				}),
			})),
		});
		const exported = (await setup(ctx)) as unknown as AttendanceExports;
		await expect(exported.countAt("p-1", "19:30")).resolves.toEqual({
			members: 3,
			weight: 10,
			represented: 1,
			guests: 0,
		});
	});
});

describe("the exports for a caller without rights", () => {
	it("tells nothing about who came, nor about a type the caller may not read", async () => {
		const { ctx } = fakeContext();
		ctx.access.canReadInternal = vi.fn(async () => false);
		ctx.types.readable = vi.fn(async () => []);
		const exported = (await setup(ctx)) as AttendanceExports;
		const nobody = { members: 0, guests: 0, total: 0 };
		await expect(exported.headcount("p-1")).resolves.toEqual(nobody);
		await expect(exported.headcountNow("p-1")).resolves.toEqual(nobody);
		await expect(exported.votersNow("p-1", "18:00")).resolves.toEqual([]);
		await expect(
			exported.electorateNow("p-1", [{ time: "18:00" }]),
		).resolves.toEqual([
			{
				recorded: false,
				count: { members: 0, weight: 0, represented: 0, guests: 0 },
				voters: [],
				decided: [],
			},
		]);
		await expect(exported.expectedWeight("board")).resolves.toBeUndefined();
		await expect(exported.quorumOf("board")).resolves.toBeUndefined();
		await expect(exported.expectedMembers("board")).resolves.toBeUndefined();
		await expect(exported.expectedPeople("board")).resolves.toEqual([]);
		expect(ctx.protocols.readTree).not.toHaveBeenCalled();
	});
});
