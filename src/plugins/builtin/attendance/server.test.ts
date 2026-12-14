import type { PluginId } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

/** A fake server context that records what the entry registers. */
function fakeContext() {
	const handlers: Record<string, (payload: never) => Promise<unknown>> = {};
	let assign: ((request: unknown) => Promise<unknown>) | undefined;
	const people = {
		getPerson: vi.fn(async () => undefined),
		resolveHandle: vi.fn(async () => undefined),
		createGuest: vi.fn(async () => ({ personId: "P-77" })),
	};
	const actions: Record<
		string,
		{
			permission: string;
			protocol?: string;
			handler: (input: unknown, c: unknown) => Promise<unknown>;
		}
	> = {};
	const ctx = {
		actions: {
			define: (name: string, def: (typeof actions)[string]) => {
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
		},
		protocols: {
			readTree: vi.fn(async () => undefined) as never,
			editFrontMatter: vi.fn(async () => ({ changed: true })),
		},
		db: {
			transaction: vi.fn(),
			delete: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
		},
	};
	return { ctx, handlers, people, actions, assign: () => assign! };
}

describe("the attendance server entry", () => {
	it("assigns a guest id through the people registry only for a guest entry without one", async () => {
		const { default: server } = await import("./server.ts");
		const { ctx, people, assign } = fakeContext();
		(server as unknown as { setup: (c: unknown) => unknown }).setup(ctx);

		expect(
			await assign()({
				kind: "entry",
				key: "attendees",
				entry: { guest: "Max" },
			}),
		).toBe("P-77");
		expect(people.createGuest).toHaveBeenCalledWith({ displayName: "Max" });
		expect(
			await assign()({
				kind: "entry",
				key: "attendees",
				entry: { guest: "Max", id: "P-1" },
			}),
		).toBeUndefined();
		expect(
			await assign()({
				kind: "entry",
				key: "attendees",
				entry: { person: "anna" },
			}),
		).toBeUndefined();
		expect(await assign()({ kind: "block", key: "attendees" })).toBeUndefined();
		expect(
			await assign()({ kind: "entry", key: "other", entry: { guest: "Max" } }),
		).toBeUndefined();
		expect(await assign()({ kind: "entry", key: "attendees" })).toBeUndefined();
		expect(people.createGuest).toHaveBeenCalledTimes(1);
	});

	it("rebuilds on indexing and forgets a deleted protocol's rows", async () => {
		const { default: server } = await import("./server.ts");
		const { ctx, handlers } = fakeContext();
		(server as unknown as { setup: (c: unknown) => unknown }).setup(ctx);

		await handlers["document.indexed"]!({ protocolId: "p-1" } as never);
		expect(ctx.protocols.readTree).toHaveBeenCalledWith("p-1", {
			version: "internal",
		});
		await handlers["protocol.delete"]!({ protocolId: "p-1" } as never);
		expect(ctx.db.delete).toHaveBeenCalled();
	});

	it("ticks a person through the protocol's structured edit, as the caller", async () => {
		const { default: server } = await import("./server.ts");
		const { ctx, actions } = fakeContext();
		(server as unknown as { setup: (c: unknown) => unknown }).setup(ctx);

		const tick = actions.setPresent!;
		expect(tick.permission).toBe("core:protocol.edit");
		expect(tick.protocol).toBe("protocolId");
		await expect(
			tick.handler(
				{ protocolId: "p-1", personId: "P-3", present: true },
				{ db: {}, actor: { kind: "user", id: "u1" } },
			),
		).resolves.toEqual({ changed: true });
		expect(ctx.protocols.editFrontMatter).toHaveBeenCalledWith(
			"p-1",
			"attendees",
			expect.any(Function),
			{ kind: "user", id: "u1" },
		);
		const writes = ctx.protocols.editFrontMatter as unknown as {
			mock: { calls: [string, string, (current: unknown) => unknown][] };
		};
		const change = writes.mock.calls[0]![2];
		expect(change(undefined)).toEqual([{ person: "P-3" }]);
	});

	it("refuses to run its people access while the people plugin is not running", async () => {
		const { default: server } = await import("./server.ts");
		const { ctx, handlers } = fakeContext();
		ctx.plugins.get = () => undefined;
		ctx.protocols.readTree = vi.fn(async () => ({
			type: "root",
			children: [{ type: "yaml", value: "attendees:\n  - anna" }],
		})) as never;
		(server as unknown as { setup: (c: unknown) => unknown }).setup(ctx);
		await expect(
			handlers["document.indexed"]!({ protocolId: "p-1" } as never),
		).rejects.toThrow("builtin:people is not running");
	});
});
