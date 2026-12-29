import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "@tingbok/plugin-sdk";
import { AccessDenied } from "../plugin/errors.ts";
import { Temporal } from "../time/index.ts";
import { actingContext, type ActorRef, createActing } from "./acting.ts";
import {
	buildServerContext,
	type ContextServices,
	PluginServiceUnavailable,
	pluginSettings,
	type SettingsStore,
} from "./server-context.ts";

const id = "fixture:ctx" as PluginId;
const SYSTEM: ActorRef = { kind: "system" };
const acting = createActing(SYSTEM);

function services(overrides: Partial<ContextServices> = {}): ContextServices {
	const registrations = {
		actions: { define: vi.fn() },
		routes: { add: vi.fn() },
		jobs: { define: vi.fn(), enqueue: vi.fn() },
		events: { define: vi.fn() },
		sitemap: { register: vi.fn() },
		identity: { assign: vi.fn() },
		availability: { define: vi.fn() },
		datasets: { register: vi.fn() },
		views: { define: vi.fn() },
	};
	return {
		id,
		version: "1.2.3",
		acting: actingContext(acting, {
			system: SYSTEM,
			anonymous: { kind: "anonymous" },
			user: async (userId) => ({ kind: "user", id: userId }),
		}),
		db: vi.fn(() => ({ marker: "db" }) as never),
		logger: { info: vi.fn() } as never,
		config: { baseUrl: "https://example.org", timeZone: "Europe/Berlin" },
		settings: { global: { get: vi.fn() } } as never,
		hooks: { before: vi.fn() } as never,
		registrations: registrations as never,
		plugins: { get: vi.fn(), version: vi.fn(), satisfies: vi.fn() } as never,
		localeOf: vi.fn(async () => "de"),
		timeZone: vi.fn(async () => "Europe/Berlin"),
		languages: () => ["en", "de"],
		...overrides,
	};
}

describe("the server context", () => {
	it("gives the plugin its identity, configuration and the host's services", async () => {
		const s = services();
		const ctx = buildServerContext(s);
		expect(ctx.id).toBe(id);
		expect(ctx.version).toBe("1.2.3");
		expect(ctx.config).toBe(s.config);
		expect(ctx.logger).toBe(s.logger);
		expect(ctx.settings).toBe(s.settings);
		expect(ctx.hooks).toBe(s.hooks);
		expect(ctx.actions).toBe(s.registrations.actions);
		expect(ctx.routes).toBe(s.registrations.routes);
		expect(ctx.jobs).toBe(s.registrations.jobs);
		expect(ctx.events).toBe(s.registrations.events);
		expect(ctx.plugins).toBe(s.plugins);
		expect(await ctx.auth.localeOf("user-1")).toBe("de");
		expect(s.localeOf).toHaveBeenCalledWith("user-1");
		expect(await ctx.time.getTimezone({ userId: "u" })).toBe("Europe/Berlin");
		expect(s.timeZone).toHaveBeenCalledWith({ userId: "u" });
		expect(ctx.languages()).toEqual(["en", "de"]);
	});

	it("answers until when a signed-in user has confirmed that it is them, and nobody else ever has", async () => {
		const until = Temporal.Instant.from("2026-12-28T12:05:00Z");
		const confirmedUntil = vi.fn(async () => until);
		const ctx = buildServerContext(services({ confirmedUntil }));
		const user = { kind: "user", id: "user-1" } as const;
		expect(await ctx.auth.confirmedUntil()).toBeUndefined();
		expect(confirmedUntil).not.toHaveBeenCalled();
		await acting.run(user, async () => {
			expect(await ctx.auth.confirmedUntil()).toBe(until);
			// A step the plugin does as the system is not the user's.
			await ctx.asSystem(async () => {
				expect(await ctx.auth.confirmedUntil()).toBeUndefined();
			});
			// A host that cannot tell confirms nobody.
			expect(
				await buildServerContext(services()).auth.confirmedUntil(),
			).toBeUndefined();
		});
	});

	it("tells the plugin who it acts for, without the groups or scopes the host knows, and lets it change that", async () => {
		const ctx = buildServerContext(services());
		expect(ctx.actor()).toEqual({ kind: "system" });
		const ada = {
			kind: "user",
			id: "ada",
			groups: new Set(["board"]),
		} as const;
		await acting.run(ada, async () => {
			expect(ctx.actor()).toEqual({ kind: "user", id: "ada" });
			expect(await ctx.asSystem(async () => ctx.actor())).toEqual(SYSTEM);
			expect(await ctx.asAnonymous(async () => ctx.actor())).toEqual({
				kind: "anonymous",
			});
		});
		expect(await ctx.asUser("bob", async () => ctx.actor())).toEqual({
			kind: "user",
			id: "bob",
		});
	});

	it("gives the plugin its own environment values, and none when the host gives no values", () => {
		expect(buildServerContext(services()).env).toEqual({});
		expect(
			buildServerContext({
				...services(),
				env: { MYORG_TOKEN: "t", MYORG_X: undefined },
			}).env,
		).toEqual({ MYORG_TOKEN: "t", MYORG_X: undefined });
	});

	it("registers its availability predicates with the host, under the plugin's own registrations", () => {
		const s = services();
		const ctx = buildServerContext(s);
		const predicate = () => true;
		ctx.availability.define("jobs", predicate);
		expect(
			(s.registrations as unknown as { availability: { define: unknown } })
				.availability.define,
		).toHaveBeenCalledWith("jobs", predicate);
	});

	it("registers its datasets with the host, under the plugin's own registrations", () => {
		const s = services();
		const ctx = buildServerContext(s);
		const definition = { name: "items" } as never;
		ctx.datasets.register(definition);
		expect(
			(s.registrations as unknown as { datasets: { register: unknown } })
				.datasets.register,
		).toHaveBeenCalledWith(definition);
	});

	it("defines the data of its blocks with the host", () => {
		const s = services();
		const definition = { load: async () => [] };
		buildServerContext(s).views.define("note", definition);
		expect(s.registrations.views.define).toHaveBeenCalledWith(
			"note",
			definition,
		);
	});

	it("opens the plugin's own database when it is first used", () => {
		const s = services();
		const ctx = buildServerContext(s);
		expect(s.db).not.toHaveBeenCalled();
		expect(ctx.db).toEqual({ marker: "db" });
		expect(s.db).toHaveBeenCalledOnce();
	});

	it("refuses a permission check when the host has no permission service", async () => {
		const ctx = buildServerContext(services());
		await expect(
			ctx.permissions.allows({
				permission: "core:protocol.read" as never,
			}),
		).resolves.toBe(false);
	});

	it("passes a permission check, with its groups, to the host", async () => {
		const permissionsAllows = vi.fn(async () => true);
		const ctx = buildServerContext(services({ permissionsAllows }));
		await expect(
			ctx.permissions.allows({
				permission: "builtin:printer.print" as never,
				groups: ["board"],
			}),
		).resolves.toBe(true);
		expect(permissionsAllows).toHaveBeenCalledWith({
			permission: "builtin:printer.print",
			groups: ["board"],
		});
	});

	it("reports every service this release lacks as unavailable, naming the method", () => {
		const ctx = buildServerContext(services()) as unknown as Record<
			string,
			Record<string, () => unknown>
		>;
		const missing = {
			storage: ["put", "get", "read", "list", "delete"],
			attachments: ["list", "read", "add", "remove"],
			rules: ["fire"],
			access: ["canRead", "canReadInternal", "canEdit"],
			protocols: [
				"get",
				"readText",
				"getType",
				"listIds",
				"edit",
				"create",
				"deletePlanned",
				"changeStatus",
				"publish",
				"unpublish",
			],
			seo: ["indexing", "site"],
			types: ["readable", "readers"],
			users: ["get", "list", "search", "withGroups"],
			secrets: ["seal", "open"],
			cache: ["cached", "invalidate"],
			http: ["fetch"],
			datasets: ["all", "list", "export", "titles", "disclose", "purge"],
		};
		for (const [service, methods] of Object.entries(missing)) {
			for (const method of methods) {
				expect(() => ctx[service]![method]!()).toThrow(
					new PluginServiceUnavailable(`${service}.${method}`),
				);
			}
		}
	});

	it("converts Markdown to plain text through the host's service", () => {
		const text = { toPlainText: vi.fn(() => ({ headings: "H", body: "B" })) };
		const ctx = buildServerContext(services({ text } as never));
		expect(ctx.text.toPlainText("## H")).toEqual({ headings: "H", body: "B" });
		expect(text.toPlainText).toHaveBeenCalledWith("## H");
	});

	it("refuses the plain-text conversion when the host does not provide it", () => {
		const ctx = buildServerContext(services());
		expect(() => ctx.text.toPlainText("x")).toThrow(
			new PluginServiceUnavailable("text.toPlainText"),
		);
	});

	it("lists the meeting types through the host's reader", async () => {
		const found = [{ id: "t-1", name: "Board", shortName: "bd" }];
		const types = { readable: vi.fn(async () => found) };
		const ctx = buildServerContext(services({ types } as never));
		await expect(ctx.types.readable({ level: "public" })).resolves.toEqual(
			found,
		);
		expect(types.readable).toHaveBeenCalledWith({ level: "public" });
	});

	it("registers sitemap sources and answers indexing through the host", async () => {
		const s = services({
			indexing: vi.fn(async () => ({
				index: true,
				source: "instance" as const,
			})),
		});
		const ctx = buildServerContext(s);
		const source = { id: "s", count: async () => 0, list: async () => [] };
		ctx.seo.registerSitemapSource(source);
		expect(s.registrations.sitemap.register).toHaveBeenCalledWith(source);
		await expect(
			ctx.seo.indexing({ kind: "plugin-page", pluginId: "a:b", path: "/" }),
		).resolves.toEqual({ index: true, source: "instance" });
	});

	it("uses the user directory the host provides", async () => {
		const user = {
			id: "u1",
			name: "Jane",
			email: "jane@example.org",
			locale: "en",
		};
		const users = {
			get: vi.fn(async () => user),
			list: vi.fn(async () => [user]),
			search: vi.fn(async () => [user]),
			withGroups: vi.fn(async () => ["u1"]),
		};
		const ctx = buildServerContext(services({ users }));
		await expect(ctx.users.get("u1")).resolves.toEqual(user);
		await expect(ctx.users.search("jan", { limit: 5 })).resolves.toEqual([
			user,
		]);
		expect(users.search).toHaveBeenCalledWith("jan", { limit: 5 });
		await expect(ctx.users.list({ limit: 1 })).resolves.toEqual([user]);
	});

	it("uses the protocol reader and access check the host provides", async () => {
		const protocols = { get: vi.fn(async () => undefined) };
		const access = { canReadInternal: vi.fn(async () => true) };
		const ctx = buildServerContext(services({ protocols, access } as never));
		await expect(ctx.protocols.get("p-1")).resolves.toBeUndefined();
		expect(protocols.get).toHaveBeenCalledWith("p-1");
		await expect(ctx.access.canReadInternal("p-1")).resolves.toBe(true);
		expect(access.canReadInternal).toHaveBeenCalledWith("p-1");
	});

	it("names the unavailable service in its message", () => {
		const error = new PluginServiceUnavailable("audit.write");
		expect(error.name).toBe("PluginServiceUnavailable");
		expect(error.service).toBe("audit.write");
		expect(error.message).toBe(
			"The host service audit.write is not part of this release",
		);
	});
});

describe("the plugin's settings", () => {
	function store() {
		const handle = {
			get: vi.fn(async () => ({ color: "red" })),
			set: vi.fn(async () => undefined),
		};
		return {
			handle,
			store: {
				global: handle,
				user: vi.fn(() => handle),
				type: vi.fn(() => handle),
			} as unknown as SettingsStore,
		};
	}

	it("reads each scope and writes as the plugin, so the audit names it", async () => {
		const { handle, store: settings } = store();
		const ctx = pluginSettings(id, settings) as unknown as {
			global: { get(): Promise<unknown>; set(p: object): Promise<void> };
			user(u: string): { get(): Promise<unknown> };
			type(t: string): { set(p: object): Promise<void> };
		};
		expect(await ctx.global.get()).toEqual({ color: "red" });
		await ctx.global.set({ color: "blue" });
		expect(handle.set).toHaveBeenCalledWith(
			{ color: "blue" },
			{ actor: { kind: "plugin", id } },
		);
		expect(await ctx.user("u-1").get()).toEqual({ color: "red" });
		expect(settings.user).toHaveBeenCalledWith("u-1");
		await ctx.type("t-1").set({ color: "green" });
		expect(settings.type).toHaveBeenCalledWith("t-1");
	});
});

describe("the rate limit service", () => {
	it("gives the plugin the host's rate limit", () => {
		const consume = vi.fn();
		const ctx = buildServerContext(
			services({ rateLimit: { consume } as never }),
		);
		expect(ctx.rateLimit.consume).toBe(consume);
	});

	it("refuses the call when the host does not provide one", async () => {
		const ctx = buildServerContext(services());
		expect(() =>
			ctx.rateLimit.consume({ key: "k", limit: 1, windowSeconds: 60 }),
		).toThrow(PluginServiceUnavailable);
	});
});

describe("the programs of a plugin", () => {
	it("are the host's, and unavailable without them", () => {
		const path = vi.fn(() => "/bin/tool");
		const ctx = buildServerContext(services({ binaries: { path } }));
		expect(ctx.binaries.path("tool")).toBe("/bin/tool");
		expect(() => buildServerContext(services()).binaries.path("tool")).toThrow(
			new PluginServiceUnavailable("binaries.path"),
		);
	});
});

describe("the audit of a plugin", () => {
	it("names whoever the code acts for, and lets only the system name somebody else", async () => {
		const ctx = buildServerContext(services());
		const execute = vi.fn(async () => undefined);
		const write = (actor?: { kind: "user"; id: string }) =>
			ctx.audit.write({ execute } as never, {
				action: "thing.done",
				...(actor === undefined ? {} : { actor }),
			});
		const ada = { kind: "user", id: "ada" } as const;
		const bob = { kind: "user", id: "bob" } as const;
		await write(ada);
		expect(execute).toHaveBeenCalledTimes(1);
		await acting.run(ada, async () => {
			await write();
			await expect(write(bob)).rejects.toThrow(AccessDenied);
		});
		expect(execute).toHaveBeenCalledTimes(2);
	});
});
