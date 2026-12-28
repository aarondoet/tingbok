import * as v from "valibot";
import { definePlugin, defineServer } from "../plugin/define.ts";
import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import { Temporal } from "../time/index.ts";
import { conformanceChecks } from "./conformance.ts";
import type { ActorRef } from "../runtime/acting.ts";
import { createTestHost, databaseFromEnv, type TestPlugin } from "./host.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	messageReference,
	sampleMessages,
} from "../../../../tests/helpers/plugin-samples.ts";

vi.mock("../../../../tests/fixtures/plugins/example-hello/i18n.gen.js", () =>
	sampleMessages("plugin_example_hello_", [
		"title",
		"description",
		"permission_greet",
		"setting_greeting",
		"greeting",
		"greet_button",
		"reset_title",
		"reset_button",
	]),
);
vi.mock("../../../../tests/fixtures/plugins/example-lib-v1/i18n.gen.js", () =>
	sampleMessages("plugin_example_lib_", ["title", "description"]),
);
vi.mock("../../../../tests/fixtures/plugins/example-consumer/i18n.gen.js", () =>
	sampleMessages("plugin_example_consumer_", ["title", "description"]),
);
vi.mock("../../../../tests/fixtures/plugins/example-surface/i18n.gen.js", () =>
	sampleMessages("plugin_example_surface_", [
		"title",
		"description",
		"permission_use",
		"starred",
		"docs_note",
		"trigger_note_taken",
		"greet",
	]),
);

vi.mock("../../../../tests/fixtures/plugins/example-leaky/i18n.gen.js", () =>
	sampleMessages("plugin_example_leaky_", ["title", "description"]),
);

const fixture = (name: string) => `../../../../tests/fixtures/plugins/${name}`;

async function load(name: string): Promise<TestPlugin> {
	const base = fixture(name);
	const manifest = (await import(`${base}/manifest.ts`)).default;
	const server = await import(`${base}/server.ts`).then(
		(module) => module.default,
		() => undefined,
	);
	return { manifest, server };
}

const fixtures = await Promise.all([
	load("example-hello"),
	load("example-lib-v1"),
	load("example-consumer"),
	load("example-surface"),
]);

/** A plugin that `example:surface` uses when it is there; the checks need only its name and version. */
const used = (name: string, version: string): TestPlugin => ({
	manifest: definePlugin({
		id: `builtin:${name}`,
		version,
		apiVersion: "^1.0.0",
		title: messageReference(`plugin_builtin_${name}_title`),
		description: messageReference(`plugin_builtin_${name}_description`),
	}),
	server: undefined,
});
const plugins = [
	...fixtures,
	used("attendance", "0.9.0"),
	used("calendar", "0.11.0"),
	used("mail", "0.7.0"),
	used("meetings", "0.12.0"),
	used("motions", "0.11.0"),
	used("people", "0.7.0"),
	used("printer", "0.4.0"),
	used("retention", "0.4.0"),
	used("search", "0.3.0"),
	used("todos", "0.14.0"),
];

// Each sample runs the conformance checks against the others, on its own scratch database.
for (const id of [
	"example:hello",
	"example:lib",
	"example:consumer",
	"example:surface",
] as const) {
	describe(`conformance of ${id}`, () => {
		const database = useTestDatabase();
		const checks = conformanceChecks({
			plugins,
			id: id as PluginId,
			database: async () => databaseFromEnv((await database).env),
		});
		for (const check of checks) it(check.name, check.run);
	});
}

describe("the exports of a plugin", () => {
	const database = useTestDatabase();

	it("answer for whoever calls them, unless the plugin asks for the system", async () => {
		const host = await createTestHost({
			plugins: [await load("example-surface")],
			database: databaseFromEnv((await database).env),
			protocols: [
				{ id: "p-1", title: "Draft", publicText: "", internalText: "" },
			],
		});
		try {
			const surface = host.exportsOf("example:surface" as PluginId) as {
				titleOf(id: string): Promise<string | undefined>;
				titleOfAny(id: string): Promise<string | undefined>;
			};
			const titles = (actor: ActorRef) =>
				host.as(actor, () =>
					Promise.all([surface.titleOf("p-1"), surface.titleOfAny("p-1")]),
				);
			expect(await titles({ kind: "anonymous" })).toEqual([undefined, "Draft"]);
			expect(await titles({ kind: "user", id: "ada" })).toEqual([
				"Draft",
				"Draft",
			]);
		} finally {
			await host.close();
		}
	});
});

describe("a plugin's changes to protocols", () => {
	const database = useTestDatabase();

	it("are its caller's in an export, and its own where it asks for the system", async () => {
		const surface = await load("example-surface");
		type Surface = {
			addItem(id: string, title: string): Promise<{ changed: boolean }>;
			record(minutes: object): Promise<string>;
			withdraw(id: string): Promise<void>;
		};
		const open = async (plugin: TestPlugin) => {
			const host = await createTestHost({
				plugins: [plugin],
				database: databaseFromEnv((await database).env),
				protocols: [],
				protocolAccess: { edit: ["editor"] },
			});
			return {
				host,
				calls: host.exportsOf("example:surface" as PluginId) as Surface,
			};
		};
		const minutes = {
			key: "1",
			typeId: "t",
			date: Temporal.PlainDate.from("2027-02-01"),
			markdown: "## Opening\n",
		};
		const declared = await open(surface);
		try {
			const { host, calls } = declared;
			const visitor = { kind: "anonymous" } as const;
			const id = await host.as(visitor, () => calls.record(minutes));
			expect(await host.as(visitor, () => calls.record(minutes))).toBe(id);
			await host.as(visitor, () => calls.withdraw(id));
			await expect(
				host.as({ kind: "user", id: "reader" }, () => calls.addItem(id, "New")),
			).rejects.toThrow();
			await expect(
				host.as({ kind: "user", id: "editor" }, () => calls.addItem(id, "New")),
			).resolves.toEqual({ changed: true });
		} finally {
			await declared.host.close();
		}
		const undeclared = await open({
			...surface,
			manifest: { ...surface.manifest, protocolAccess: [] },
		});
		try {
			await expect(undeclared.calls.record(minutes)).rejects.toThrow(
				'protocolAccess: ["create"]',
			);
		} finally {
			await undeclared.host.close();
		}
	});
});

describe("the confidentiality check", () => {
	const database = useTestDatabase();
	const find = (checks: ReturnType<typeof conformanceChecks>) =>
		checks.find((c) => c.name.startsWith("keeps internal text"))!;

	it("fails a plugin whose public route returns internal text", async () => {
		const leaky = await load("example-leaky");
		const check = find(
			conformanceChecks({
				plugins: [leaky],
				id: "example:leaky" as PluginId,
				database: async () => databaseFromEnv((await database).env),
			}),
		);
		await expect(check.run()).rejects.toThrow(/internal protocol text/);
	});

	it("starts a plugin with the programs it is given, and with no other", async () => {
		const leaky = await load("example-leaky");
		const path = vi.fn();
		const server = defineServer({
			manifest: {},
			actions: {},
			setup: ({ binaries }) => {
				path(binaries.path("tool"));
			},
		});
		const run = (binaries?: Record<PluginId, Record<string, string>>) =>
			find(
				conformanceChecks({
					plugins: [{ ...leaky, server }],
					id: "example:leaky" as PluginId,
					database: async () => databaseFromEnv((await database).env),
					...(binaries && { binaries }),
				}),
			).run();
		await run({ "example:leaky": { tool: "/bin/tool" } });
		expect(path).toHaveBeenCalledWith("/bin/tool");
		await expect(run()).rejects.toThrow();
		await expect(run({ "example:leaky": {} })).rejects.toThrow(
			"The program tool of example:leaky is not part of this build",
		);
	});

	const withServer = async (server: TestPlugin["server"]) => {
		const leaky = await load("example-leaky");
		return find(
			conformanceChecks({
				plugins: [{ ...leaky, server }],
				id: "example:leaky" as PluginId,
				database: async () => databaseFromEnv((await database).env),
			}),
		);
	};

	it("passes a plugin that reads the public version, rejects bad input, or needs more than public read", async () => {
		const check = await withServer(
			defineServer({
				manifest: {},
				actions: {
					show: { input: v.object({}) },
					boom: { input: v.object({}) },
				},
				setup: ({ routes, actions, protocols }) => {
					routes.add({
						method: "GET",
						path: "/public",
						auth: "public",
						input: v.object({ protocolId: v.string() }),
						handler: async ({ protocolId }) => ({
							text: await protocols.readText(protocolId, { version: "public" }),
						}),
					});
					routes.add({
						method: "GET",
						path: "/edit",
						permission: "core:protocol.edit",
						handler: async () => ({
							text: await protocols.readText(
								"00000000-0000-4000-8000-000000000c0f",
								{ version: "internal" },
							),
						}),
					});
					actions.define("show", {
						input: v.object({}),
						permission: "core:protocol.read",
						handler: async () => undefined,
					});
					actions.define("boom", {
						input: v.object({}),
						permission: "core:protocol.read",
						handler: async () => {
							throw new Error("bad input");
						},
					});
				},
			}) as never,
		);
		await check.run();
	});

	it("fails a plugin whose public-read action returns internal text", async () => {
		const check = await withServer(
			defineServer({
				manifest: {},
				actions: { leak: { input: v.object({}) } },
				setup: ({ actions, asSystem, protocols }) => {
					actions.define("leak", {
						input: v.object({}),
						permission: "core:protocol.read",
						handler: async () =>
							asSystem(() =>
								protocols.readText("00000000-0000-4000-8000-000000000c0f", {
									version: "internal",
								}),
							),
					});
				},
			}) as never,
		);
		await expect(check.run()).rejects.toThrow(/action leak/);
	});

	it.each(["raw", "form"] as const)(
		"fails a plugin whose public route with a %s body answers with internal text",
		async (body) => {
			const check = await withServer(
				defineServer({
					manifest: {},
					actions: {},
					setup: ({ routes, asSystem, protocols }) => {
						const answer = (protocolId: unknown) =>
							asSystem(async () => {
								const text = await protocols.readText(String(protocolId), {
									version: "internal",
								});
								return new Response(text);
							});
						const target = { method: "POST", path: "/leak" } as const;
						const open = { auth: "public", maxBytes: 1000 } as const;
						if (body === "raw") {
							routes.add({
								...target,
								...open,
								body,
								handler: (bytes) =>
									answer(
										(
											JSON.parse(new TextDecoder().decode(bytes)) as {
												protocolId: string;
											}
										).protocolId,
									),
							});
						} else {
							routes.add({
								...target,
								...open,
								body,
								handler: (form) => answer(form.get("protocolId")),
							});
						}
					},
				}) as never,
			);
			await expect(check.run()).rejects.toThrow(/POST \/leak returns internal/);
		},
	);

	it("fails a plugin whose public route hands out an internal attachment", async () => {
		const check = await withServer(
			defineServer({
				manifest: {},
				actions: {},
				setup: ({ routes, asSystem, attachments }) => {
					routes.add({
						method: "GET",
						path: "/files/:protocol/:file",
						auth: "public",
						handler: (_input, { params }) =>
							asSystem(async () => {
								const file = await attachments.read(
									params.protocol!,
									params.file!,
								);
								return new Response(file!.body);
							}),
					});
				},
			}) as never,
		);
		await expect(check.run()).rejects.toThrow(/GET \/files/);
	});

	it("fails a plugin whose block view gets internal text for the public page", async () => {
		const check = await withServer(
			defineServer({
				manifest: {},
				actions: {},
				setup: ({ views, asSystem, protocols }) => {
					views.define("leak", {
						load: ({ protocolId, blocks }) =>
							Promise.all(
								blocks.map(() =>
									asSystem(() =>
										protocols.readText(protocolId, { version: "internal" }),
									),
								),
							),
					});
				},
			}) as never,
		);
		await expect(check.run()).rejects.toThrow(/the view of "leak"/);
	});
});

describe("the SEO head check", () => {
	const database = useTestDatabase();
	const find = async (server: TestPlugin["server"]) => {
		const leaky = await load("example-leaky");
		return conformanceChecks({
			plugins: [{ ...leaky, server }],
			id: "example:leaky" as PluginId,
			database: async () => databaseFromEnv((await database).env),
		}).find((c) => c.name.startsWith("keeps internal text out of the head"))!;
	};
	const protocolId = "00000000-0000-4000-8000-000000000c0f";

	it("passes a plugin that leaves the head alone", async () => {
		const check = await find(
			defineServer({ manifest: {}, actions: {}, setup: () => {} }) as never,
		);
		await check.run();
	});

	it("fails a plugin whose head handler adds internal text", async () => {
		const check = await find(
			defineServer({
				manifest: {},
				actions: {},
				setup: ({ hooks, protocols }) => {
					hooks.wrap("seo.head", async (next, payload) => {
						const head = (await next()) as { description?: string };
						const text = await protocols.readText(protocolId, {
							version: "internal",
						});
						return { ...head, description: text, page: payload.page };
					});
				},
			}) as never,
		);
		await expect(check.run()).rejects.toThrow(/head data of a public page/);
	});
});
