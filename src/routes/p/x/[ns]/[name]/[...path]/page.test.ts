import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { expect, it, vi } from "vitest";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import { load } from "./+page.ts";

const runtime = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("#lib/plugin-runtime/client/load.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("#lib/plugin-runtime/client/load.ts")
	>()),
	runtimeFor: () => runtime.current,
}));

it("passes the title of the public page from the plugin that registered it", async () => {
	const title = (() => "Hello") as unknown as never;
	runtime.current = new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest: {
				id: "builtin:todos",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient((ctx) => {
				ctx.ui.route("/hello", (() => undefined) as never, {
					public: true,
					title,
				});
			}),
		},
	]);
	const data = await load({
		data: { segments: ["builtin", "todos", "hello"] },
		parent: async () => ({ plugins: ["builtin:todos"] }),
	} as never);
	expect(data).toEqual({ segments: ["builtin", "todos", "hello"], title });
});

it("has no title for a page that does not match", async () => {
	runtime.current = new ClientRuntime([]);
	const data = await load({
		data: { segments: ["builtin", "todos", "gone"] },
		parent: async () => ({ plugins: [] }),
	} as never);
	expect(data).toEqual({
		segments: ["builtin", "todos", "gone"],
		title: undefined,
	});
});
