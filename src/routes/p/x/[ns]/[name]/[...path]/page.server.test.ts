import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import { useLocale } from "../../../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.server.ts";

useLocale("en");

const runtime = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("#lib/plugin-runtime/client/load.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("#lib/plugin-runtime/client/load.ts")
	>()),
	runtimeFor: () => runtime.current,
}));

vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	hookEngine: { core: { run: async () => undefined } },
	activePluginIds: () => [],
	registrations: {},
	runInPluginTransaction: async () => undefined,
}));
vi.mock("#lib/server/db/index.ts", () => ({ db: () => undefined }));
vi.mock("#lib/server/permissions/request.ts", () => ({
	actorOf: () => ({ kind: "anonymous" }),
	requestPolicy: async () => ({}),
}));
vi.mock("#lib/server/permissions/resources.ts", () => ({
	resourceRefsOf: () => ({
		protocolRef: async () => undefined,
		meetingTypeRef: async () => undefined,
	}),
}));
vi.mock("#lib/server/seo/index.ts", async () => ({
	...(await vi.importActual<object>("#lib/server/seo/public-page.ts")),
	...(await vi.importActual<object>("#lib/server/seo/indexing.ts")),
	instanceNoindex: () => false,
	seoSettings: async () => ({ value: { siteName: "Tingbok" }, version: 0 }),
}));
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ publicUrl: "https://t.example.org" }),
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
const headers: Record<string, string> = {};
const event = (pathname: string, user: unknown = null) =>
	({
		setHeaders: (values: Record<string, string>) =>
			Object.assign(headers, values),
		params: {
			ns: "builtin",
			name: "todos",
			path: pathname.split("/").slice(5).join("/"),
		},
		parent: async () => ({ plugins: ["builtin:todos"] }),
		locals: { user, i18n: { locale: "en" } },
		url: new URL(`http://tingbok.test${pathname}`),
		getClientAddress: () => "192.0.2.9",
	}) as never;

describe("the public plugin page load", () => {
	it("serves a public page to an anonymous visitor", async () => {
		register("/hello", true);
		const data = (await load(event("/p/x/builtin/todos/hello"))) as {
			segments: string[];
			seo: { canonical: string; robots: string };
		};
		expect(data.segments).toEqual(["builtin", "todos", "hello"]);
		// The page opts into indexing: the instance default is "index".
		expect(headers["x-robots-tag"]).toBe("index, follow");
		expect(data.seo).toMatchObject({
			canonical: "https://t.example.org/p/x/builtin/todos/hello",
			robots: "index, follow",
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
