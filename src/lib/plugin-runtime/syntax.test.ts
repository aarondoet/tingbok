import { beforeEach, describe, expect, it, vi } from "vitest";

const running = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("./instance.ts", () => ({ activePluginIds: () => running.ids }));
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

const { liveSyntaxRegistry, registrationsOf } = await import("./syntax.ts");

describe("the live syntax registry", () => {
	beforeEach(() => {
		running.ids = [];
	});

	it("lists the running plugins that contribute syntax, in their order", () => {
		expect(
			registrationsOf(["builtin:plain", "builtin:people", "builtin:absent"]),
		).toEqual([
			{
				pluginId: "builtin:people",
				contribution: {
					identity: { namespace: "P", assign: expect.any(Function) },
				},
			},
		]);
	});

	it("is core alone when no running plugin contributes syntax", () => {
		running.ids = ["builtin:plain"];
		expect(liveSyntaxRegistry().registrations).toEqual([]);
	});

	it("includes the contributions of the running plugins and is rebuilt when they change", () => {
		running.ids = ["builtin:people"];
		const withPeople = liveSyntaxRegistry();
		expect(withPeople.registrations.map((entry) => entry.pluginId)).toEqual([
			"builtin:people",
		]);
		expect(liveSyntaxRegistry()).toBe(withPeople);

		running.ids = [];
		expect(liveSyntaxRegistry()).not.toBe(withPeople);
		expect(liveSyntaxRegistry().registrations).toEqual([]);
	});
});
