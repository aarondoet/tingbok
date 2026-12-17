import { describe, expect, it, vi } from "vitest";
import { load } from "./+page.server.ts";

const loaded = vi.hoisted(() => ({ calls: [] as unknown[] }));

vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	activePluginIds: () => ["builtin:search"],
	registrations: {},
	runInPluginTransaction: async () => undefined,
}));
vi.mock("#lib/plugin-runtime/pages.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("#lib/plugin-runtime/pages.ts")>()),
	loadPageData: async (options: unknown) => {
		loaded.calls.push(options);
		return { params: { q: "rat" }, output: { total: 2 } };
	},
}));
vi.mock("#lib/server/db/index.ts", () => ({ db: () => undefined }));
vi.mock("#lib/server/permissions/request.ts", () => ({
	actorOf: () => ({ kind: "user", id: "u-anna" }),
	requestPolicy: async () => ({}),
}));
vi.mock("#lib/server/permissions/resources.ts", () => ({
	resourceRefsOf: () => ({
		protocolRef: async () => undefined,
		meetingTypeRef: async () => undefined,
	}),
}));

describe("the app's plugin page server load", () => {
	it("loads the page data of the plugin's page for the signed-in user", async () => {
		const data = await load({
			params: { ns: "builtin", name: "search", path: undefined },
			locals: {},
			url: new URL("http://tingbok.test/x/builtin/search?q=rat"),
			getClientAddress: () => "192.0.2.9",
		} as never);
		expect(data).toEqual({
			pageData: { params: { q: "rat" }, output: { total: 2 } },
		});
		expect(loaded.calls.at(-1)).toMatchObject({
			plugin: "builtin:search",
			path: "/",
			active: ["builtin:search"],
			actor: { kind: "user", id: "u-anna" },
			clientAddress: "192.0.2.9",
		});
	});
});
