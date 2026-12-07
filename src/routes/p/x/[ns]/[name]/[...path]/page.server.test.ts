import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import { load } from "./+page.server.ts";

const runtime = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("#lib/plugin-runtime/client/load.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("#lib/plugin-runtime/client/load.ts")
	>()),
	runtimeFor: () => runtime.current,
}));

const manifest = {
	id: "builtin:todos",
	version: "1.0.0",
} as unknown as PluginManifest;
const register = (path: string, isPublic: boolean) => {
	runtime.current = new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest,
			entry: defineClient((ctx) => {
				ctx.ui.route(path, (() => undefined) as never, { public: isPublic });
			}),
		},
	]);
};
const event = (pathname: string, user: unknown = null) =>
	({
		params: {
			ns: "builtin",
			name: "todos",
			path: pathname.split("/").slice(5).join("/"),
		},
		parent: async () => ({ plugins: ["builtin:todos"] }),
		locals: { user },
		url: new URL(`http://tingbok.test${pathname}`),
	}) as never;

describe("the public plugin page load", () => {
	it("serves a public page to an anonymous visitor", async () => {
		register("/hello", true);
		expect(await load(event("/p/x/builtin/todos/hello"))).toEqual({
			segments: ["builtin", "todos", "hello"],
		});
	});

	it("sends an anonymous visitor to sign in for a page that is not public", async () => {
		register("/private", false);
		await expect(
			load(event("/p/x/builtin/todos/private")),
		).rejects.toMatchObject({
			status: 303,
			location: "/login?redirect=%2Fp%2Fx%2Fbuiltin%2Ftodos%2Fprivate",
		});
	});

	it("sends a signed-in user to the page in the app, not to sign-in", async () => {
		register("/private", false);
		await expect(
			load(event("/p/x/builtin/todos/private", { id: "u1" })),
		).rejects.toMatchObject({
			status: 303,
			location: "/x/builtin/todos/private",
		});
	});

	it("answers 404 for a path that no enabled plugin registers", async () => {
		register("/hello", true);
		await expect(load(event("/p/x/builtin/todos/none"))).rejects.toMatchObject({
			status: 404,
		});
	});
});
