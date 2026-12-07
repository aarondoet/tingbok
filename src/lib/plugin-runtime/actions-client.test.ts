import { describe, expect, it, vi } from "vitest";

const callPluginAction = vi.hoisted(() =>
	vi.fn(async (input: { name: string; input: unknown }) => ({ echoed: input })),
);
vi.mock("#lib/remote/plugin-actions.remote.ts", () => ({ callPluginAction }));

const { pluginActions } = await import("./actions-client.ts");

describe("pluginActions", () => {
	it("calls each action through callPluginAction with its plugin, name and input", async () => {
		const client = pluginActions("builtin:todos" as never) as unknown as Record<
			string,
			(input: unknown) => Promise<unknown>
		>;
		await expect(client.listMine({ week: 3 })).resolves.toEqual({
			echoed: { plugin: "builtin:todos", name: "listMine", input: { week: 3 } },
		});
		expect(callPluginAction).toHaveBeenCalledWith({
			plugin: "builtin:todos",
			name: "listMine",
			input: { week: 3 },
		});
	});
});
