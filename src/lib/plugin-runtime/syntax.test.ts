import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	ids: [] as string[],
	handlers: new Map<string, (request: unknown) => Promise<string>>(),
}));
vi.mock("./instance.ts", () => ({
	activePluginIds: () => state.ids,
	registrations: {
		identityAssignOf: (id: string) => state.handlers.get(id),
	},
}));
vi.mock("./bundled.ts", () => ({
	bundled: [
		{
			id: "builtin:people",
			sourceId: 1,
			manifest: {
				syntax: {
					identity: { namespace: "P", assign: async () => undefined },
				},
			},
		},
		{ id: "builtin:plain", sourceId: 2, manifest: {} },
	],
}));

const { liveSyntaxRegistry, parsedTreeOf, registrationsOf } =
	await import("./syntax.ts");

describe("the live syntax registry", () => {
	beforeEach(() => {
		state.ids = [];
		state.handlers.clear();
	});

	it("lists the running plugins that contribute syntax, in their order", () => {
		const [people, ...rest] = registrationsOf([
			"builtin:plain",
			"builtin:people",
			"builtin:absent",
		]);
		expect(rest).toEqual([]);
		expect(people?.pluginId).toBe("builtin:people");
		expect(people?.contribution.identity?.namespace).toBe("P");
	});

	it("is core alone when no running plugin contributes syntax", () => {
		state.ids = ["builtin:plain"];
		expect(liveSyntaxRegistry().registrations).toEqual([]);
	});

	it("includes the contributions of the running plugins and is rebuilt when they change", () => {
		state.ids = ["builtin:people"];
		const withPeople = liveSyntaxRegistry();
		expect(withPeople.registrations.map((entry) => entry.pluginId)).toEqual([
			"builtin:people",
		]);
		expect(liveSyntaxRegistry()).toBe(withPeople);

		state.ids = [];
		expect(liveSyntaxRegistry()).not.toBe(withPeople);
		expect(liveSyntaxRegistry().registrations).toEqual([]);
	});

	it("answers the ID pass through the plugin's server handler, and falls back to the manifest", async () => {
		const request = { namespace: "P", kind: "entry" };
		const manifestAssign = vi.fn(async () => undefined);
		const registrationsFor = registrationsOf(
			["builtin:people"],
			[
				{
					id: "builtin:people",
					sourceId: 1,
					manifest: {
						syntax: { identity: { namespace: "P", assign: manifestAssign } },
					},
				} as never,
			],
			() => undefined,
		);
		const fallback = registrationsFor[0]?.contribution.identity?.assign;
		expect(await fallback?.(request as never)).toBeUndefined();
		expect(manifestAssign).toHaveBeenCalledWith(request);

		// A plugin that contributes syntax without an identity has nothing to answer the ID pass with.
		expect(
			registrationsOf(
				["builtin:plain"],
				[
					{
						id: "builtin:plain",
						sourceId: 2,
						manifest: { syntax: {} },
					} as never,
				],
			)[0]?.contribution,
		).toEqual({});

		// Without a server handler argument, the bundled manifests answer.
		const bundledOnly = registrationsOf(["builtin:people"]);
		expect(
			await bundledOnly[0]?.contribution.identity?.assign(request as never),
		).toBeUndefined();

		const served = registrationsOf(
			["builtin:people"],
			[
				{
					id: "builtin:people",
					sourceId: 1,
					manifest: {
						syntax: { identity: { namespace: "P", assign: manifestAssign } },
					},
				} as never,
			],
			() => async () => "P-9",
		);
		expect(
			await served[0]?.contribution.identity?.assign(request as never),
		).toBe("P-9");
		expect(manifestAssign).toHaveBeenCalledTimes(1);
	});

	it("uses a server handler registered after the registry was built", async () => {
		state.ids = ["builtin:people"];
		const registry = liveSyntaxRegistry();
		state.handlers.set("builtin:people", async () => "P-7");
		const owner = registry.registrations[0]?.contribution.identity;
		expect(await owner?.assign({ namespace: "P" } as never)).toBe("P-7");
	});
});

describe("the parsed tree of a protocol", () => {
	it("is the indexable tree of the text, parsed with the live registry", () => {
		const tree = parsedTreeOf("---\nattendees:\n  - anna\n---\n\n## Opening\n");
		expect(tree.type).toBe("root");
		expect(tree.children[0]).toMatchObject({ type: "yaml" });
	});
});
