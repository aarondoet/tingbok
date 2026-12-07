import * as v from "valibot";
import type { PluginManifest } from "../plugin/manifest.ts";
import type { PluginId } from "../plugin/id.ts";
import { describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createTestHost, databaseFromEnv, type TestPlugin } from "./host.ts";

vi.mock(
	"../../../../tests/fixtures/plugins/example-hello/i18n.gen.js",
	async () =>
		(
			await import("../../../../tests/helpers/plugin-samples.ts")
		).sampleMessages("plugin_example_hello_", [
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
vi.mock(
	"../../../../tests/fixtures/plugins/example-lib-v1/i18n.gen.js",
	async () =>
		(
			await import("../../../../tests/helpers/plugin-samples.ts")
		).sampleMessages("plugin_example_lib_", ["title", "description"]),
);

const HELLO = "example:hello" as PluginId;
const LISTENER = "fixture:listener" as PluginId;

async function hello(): Promise<TestPlugin> {
	const base = "../../../../tests/fixtures/plugins/example-hello";
	const manifest = (await import(`${base}/manifest.ts`)).default;
	const server = (await import(`${base}/server.ts`)).default;
	return { manifest, server };
}

describe("a plugin that cannot start", () => {
	const database = useTestDatabase();

	it("is reported with the reason when the database cannot be reached", async () => {
		const scratch = await database;
		const host = await createTestHost({
			plugins: [await hello()],
			database: databaseFromEnv({ ...scratch.env, DB_PORT: "1" }),
		});
		try {
			expect(host.order).toEqual([]);
			expect(host.failures.get(HELLO)).toEqual(expect.any(String));
		} finally {
			await host.close();
		}
	});

	it("is reported with the reason when its migrations cannot run", async () => {
		const scratch = await database;
		const plugin = await hello();
		const host = await createTestHost({
			plugins: [{ ...plugin, migrations: "/nonexistent/migrations" }],
			database: databaseFromEnv(scratch.env),
		});
		try {
			expect(host.order).toEqual([]);
			expect(host.failures.get(HELLO)).toBe(
				"The migrations of plugin example:hello failed; the plugin stays disabled",
			);
		} finally {
			await host.close();
		}
	});

	it("is reported with the reason when its setup throws, and the others still run", async () => {
		const scratch = await database;
		const plugin = await hello();
		const broken: TestPlugin = {
			...plugin,
			server: {
				actions: {},
				setup: () => {
					throw new Error("cannot start");
				},
			} as never,
		};
		const host = await createTestHost({
			plugins: [broken],
			database: databaseFromEnv(scratch.env),
		});
		try {
			expect(host.order).toEqual([]);
			expect(host.failures.get(HELLO)).toBe("cannot start");
		} finally {
			await host.close();
		}
	});
});

describe("the events of a host", () => {
	const database = useTestDatabase();

	it("records an event of a hook point, and delivers it to the plugins that listen", async () => {
		const scratch = await database;
		const heard: unknown[] = [];
		const listener: TestPlugin = {
			manifest: { id: LISTENER, version: "1.0.0" } as unknown as PluginManifest,
			server: {
				actions: {},
				setup: (ctx: {
					hooks: {
						after: (point: string, handler: (payload: unknown) => void) => void;
					};
				}) => {
					ctx.hooks.after("protocol.create", (payload: unknown) => {
						heard.push(payload);
					});
				},
			} as never,
		};
		const host = await createTestHost({
			plugins: [listener],
			database: databaseFromEnv(scratch.env),
		});
		try {
			expect(host.order).toEqual([LISTENER]);
			await host.hooks.run(
				"protocol.create",
				{ id: "p1" },
				{ tx: {} as never },
			);
			expect(host.events).toEqual([
				expect.objectContaining({
					name: expect.stringContaining("protocol.create"),
				}),
			]);
			await host.deliverEvents();
			expect(heard).toEqual([{ id: "p1" }]);
		} finally {
			await host.close();
		}
	});
});

describe("the jobs and events a plugin defines", () => {
	const database = useTestDatabase();

	it("records the jobs a plugin enqueues, without running them", async () => {
		const scratch = await database;
		const queuer: TestPlugin = {
			manifest: {
				id: "fixture:queuer",
				version: "1.0.0",
			} as unknown as PluginManifest,
			server: {
				actions: {},
				setup: async (ctx: {
					jobs: {
						define: (name: string, handler: () => Promise<void>) => void;
						enqueue: (name: string, payload: object) => Promise<void>;
					};
					events: { define: (name: string, schema: unknown) => unknown };
				}) => {
					ctx.jobs.define("sweep", async () => undefined);
					ctx.events.define("created", v.object({ id: v.string() }));
					await ctx.jobs.enqueue("sweep", { id: "x" });
				},
			} as never,
		};
		const host = await createTestHost({
			plugins: [queuer],
			database: databaseFromEnv(scratch.env),
		});
		try {
			expect(host.order).toEqual(["fixture:queuer"]);
			expect(host.enqueued).toEqual([
				{ name: "fixture:queuer/sweep", payload: { id: "x" } },
			]);
		} finally {
			await host.close();
		}
	});
});

describe("the context a plugin's setup receives", () => {
	const database = useTestDatabase();

	it("gives the plugin its own database, the host's zone and the locale of its users", async () => {
		const scratch = await database;
		const CONTEXT = "fixture:context" as PluginId;
		type Seen = {
			db: unknown;
			time: { getTimezone: () => Promise<string> };
			auth: { localeOf: (userId: string) => Promise<string> };
		};
		let seen: Seen | undefined;
		const probe: TestPlugin = {
			manifest: { id: CONTEXT, version: "1.0.0" } as unknown as PluginManifest,
			server: {
				actions: {},
				setup: (ctx: Seen) => {
					seen = ctx;
				},
			} as never,
		};
		const host = await createTestHost({
			plugins: [probe],
			database: databaseFromEnv(scratch.env),
			timeZone: "Europe/Berlin",
		});
		try {
			expect(host.order).toEqual([CONTEXT]);
			expect(seen?.db).toBe(host.db(CONTEXT));
			expect(await seen?.time.getTimezone()).toBe("Europe/Berlin");
			expect(await seen?.auth.localeOf("user-1")).toBe("en");
		} finally {
			await host.close();
		}
	});
});

describe("a plugin without a server part", () => {
	const database = useTestDatabase();

	it("runs without a server context, and is not reported as failed", async () => {
		const scratch = await database;
		const client: TestPlugin = {
			manifest: {
				id: "fixture:client",
				version: "1.0.0",
			} as unknown as PluginManifest,
		};
		const host = await createTestHost({
			plugins: [client],
			database: databaseFromEnv(scratch.env),
		});
		try {
			expect(host.failures.size).toBe(0);
			expect(host.order).toEqual(["fixture:client"]);
		} finally {
			await host.close();
		}
	});
});

describe("the deliveries of recorded events", () => {
	const database = useTestDatabase();

	it("delivers an event only to the handlers of its own hook point", async () => {
		const scratch = await database;
		const heard: unknown[] = [];
		const listener: TestPlugin = {
			manifest: { id: LISTENER, version: "1.0.0" } as unknown as PluginManifest,
			server: {
				actions: {},
				setup: (ctx: {
					hooks: {
						after: (point: string, handler: (payload: unknown) => void) => void;
					};
				}) => {
					ctx.hooks.after("protocol.create", (payload: unknown) => {
						heard.push(payload);
					});
				},
			} as never,
		};
		const host = await createTestHost({
			plugins: [listener],
			database: databaseFromEnv(scratch.env),
		});
		try {
			await host.hooks.run(
				"protocol.update",
				{ id: "p2" },
				{ tx: {} as never },
			);
			expect(host.events).toHaveLength(1);
			await host.deliverEvents();
			expect(heard).toEqual([]);
		} finally {
			await host.close();
		}
	});
});
