import type { AttendanceExports } from "./types.ts";
import type { PluginId } from "@tingbok/plugin-sdk";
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
		},
		settings: {
			type: vi.fn(() => ({ get: async () => ({}) as Record<string, unknown> })),
		},
		protocols: {
			readTree: vi.fn(async () => undefined) as never,
			get: vi.fn(async () => undefined) as never,
			editFrontMatter: vi.fn(async () => ({ changed: true })),
		},
		types: {
			readableBy: vi.fn(
				async () => [] as { id: string; name: string; shortName: string }[],
			),
		},
		db: {
			// The transaction runs its callback on a transaction handle, as the rebuild needs.
			transaction: vi.fn(async (run: (tx: unknown) => unknown) =>
				run({
					execute: vi.fn(async () => undefined),
					delete: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
					insert: vi.fn(() => ({ values: vi.fn(async () => undefined) })),
				}),
			),
			delete: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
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
		expect(ctx.db.delete).toHaveBeenCalled();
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
			actor: USER,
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
		ctx.protocols.get = vi.fn(async () => ({ typeId: "board" })) as never;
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
		ctx.protocols.get = vi.fn(async () => ({ typeId: "board" })) as never;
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

describe("the types action", () => {
	it("lists the meeting types the caller may read, behind the statistics permission", async () => {
		const fake = fakeContext();
		const found = [{ id: "t-1", name: "Board", shortName: "bd" }];
		fake.ctx.types.readableBy.mockResolvedValueOnce(found);
		await setup(fake.ctx);
		const action = fake.actions.types!;
		expect(action.permission).toBe("builtin:attendance.statistics");
		expect(action.protocol).toBeUndefined();
		expect(action.meetingType).toBeUndefined();
		await expect(
			action.handler({}, { actor: { kind: "user", id: "u-1" } }),
		).resolves.toEqual(found);
		expect(fake.ctx.types.readableBy).toHaveBeenCalledWith({
			kind: "user",
			id: "u-1",
		});
	});
});
