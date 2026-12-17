import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import { load } from "./+page.ts";

const runtime = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("#lib/plugin-runtime/client/load.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("#lib/plugin-runtime/client/load.ts")
	>()),
	runtimeFor: () => runtime.current,
}));

const label = (() => "Todo page") as unknown as never;

describe("the app's plugin page load", () => {
	it("returns the segments and the title of a page of an enabled plugin", async () => {
		runtime.current = new ClientRuntime([
			{
				id: "builtin:todos",
				version: "1.0.0",
				manifest: {
					id: "builtin:todos",
					version: "1.0.0",
				} as unknown as PluginManifest,
				entry: defineClient((ctx) => {
					ctx.ui.route("/tasks/:id", (() => undefined) as never, {
						title: label,
					});
				}),
			},
		]);
		const pageData = { params: { q: "rat" }, output: { total: 1 } };
		const data = await load({
			params: { ns: "builtin", name: "todos", path: "tasks/4" },
			parent: async () => ({ plugins: ["builtin:todos"] }),
			data: { pageData },
		} as never);
		expect(data).toEqual({
			segments: ["builtin", "todos", "tasks", "4"],
			title: label,
			pageData,
		});
	});

	it("answers 404 for a page that no enabled plugin registers", async () => {
		runtime.current = new ClientRuntime([]);
		await expect(
			load({
				params: { ns: "builtin", name: "todos", path: "nope" },
				parent: async () => ({ plugins: [] }),
			} as never),
		).rejects.toMatchObject({ status: 404 });
	});
});
