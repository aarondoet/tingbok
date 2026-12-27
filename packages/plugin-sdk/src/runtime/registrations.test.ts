import type { PluginId } from "../plugin/id.ts";
import { describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import {
	createRegistrations,
	parseRoutePath,
	PLUGIN_JOB_RETRY,
	RegistrationError,
	type RegistrationDeps,
} from "./registrations.ts";
import { Temporal } from "../time/index.ts";
import { liveKey } from "./live.ts";
import type { DatasetDefinition } from "../plugin/datasets.ts";

const TODOS = "builtin:todos" as PluginId;
const OTHER = "builtin:other" as PluginId;

function setup(active: readonly PluginId[] = [TODOS, OTHER]) {
	const deps = {
		isActive: vi.fn((plugin: PluginId) => active.includes(plugin)),
		recordEvent: vi.fn(async () => undefined),
		subscribeEvent: vi.fn(),
		signalLive: vi.fn(async () => undefined),
		asSystem: <T>(fn: () => T) => fn(),
		enqueue: vi.fn(async () => "job-id"),
		cancelQueued: vi.fn(async () => 2),
	};
	const registrations = createRegistrations(deps as RegistrationDeps);
	return { deps, registrations, todos: registrations.registrar(TODOS) };
}

const action = (overrides = {}) => ({
	input: v.object({ id: v.string() }),
	permission: "builtin:todos.read" as never,
	handler: async () => ({ ok: true }),
	...overrides,
});

const route = (overrides = {}) => ({
	auth: "public" as const,
	handler: async () => undefined,
	...overrides,
});

describe("parsing route paths", () => {
	it("reads literals and parameters, and refuses malformed paths", () => {
		expect(parseRoutePath("/")).toEqual([]);
		expect(parseRoutePath("/items/:id")).toEqual([
			{ literal: "items" },
			{ param: "id" },
		]);
		expect(() => parseRoutePath("items")).toThrow('starts with "/"');
		expect(() => parseRoutePath("/a//b")).toThrow("neither a name");
		expect(() => parseRoutePath("/a/")).toThrow("neither a name");
		expect(() => parseRoutePath("/Bad")).toThrow("neither a name");
		expect(() => parseRoutePath("/:")).toThrow("neither a name");
	});
});

describe("actions", () => {
	it("registers an action that is found while its plugin is active", () => {
		const { registrations, todos } = setup();
		const def = action();
		todos.actions.define("listMine", def as never);
		expect(registrations.action(TODOS, "listMine")).toEqual({
			plugin: TODOS,
			name: "listMine",
			def,
		});
		expect(registrations.action(TODOS, "missing")).toBeUndefined();
		expect(registrations.action(OTHER, "listMine")).toBeUndefined();
	});

	it("hides every action of a plugin that is not active", () => {
		const { registrations, todos } = setup([OTHER]);
		todos.actions.define("listMine", action() as never);
		expect(registrations.action(TODOS, "listMine")).toBeUndefined();
	});

	it("refuses an invalid name, a duplicate and audit entries", () => {
		const { todos } = setup();
		expect(() => todos.actions.define("1bad", action() as never)).toThrow(
			RegistrationError,
		);
		todos.actions.define("ok", action() as never);
		expect(() => todos.actions.define("ok", action() as never)).toThrow(
			"already registered",
		);
		expect(() =>
			todos.actions.define("audited", action({ audit: true }) as never),
		).toThrow("asks for audit entries");
	});
});

describe("routes", () => {
	it("matches a route of an active plugin by method and path", () => {
		const { registrations, todos } = setup();
		const handler = vi.fn();
		todos.routes.add({
			method: "GET",
			path: "/items/:id",
			...route({ handler }),
		} as never);
		const found = registrations.match(TODOS, "GET", ["items", "7"]);
		expect(found?.params).toEqual({ id: "7" });
		expect(found?.route.plugin).toBe(TODOS);
		expect(registrations.match(TODOS, "POST", ["items", "7"])).toBeUndefined();
		expect(registrations.match(TODOS, "GET", ["items"])).toBeUndefined();
		expect(registrations.match(TODOS, "GET", ["items", ""])).toBeUndefined();
		expect(registrations.match(OTHER, "GET", ["items", "7"])).toBeUndefined();
	});

	it("prefers the route with more literal segments", () => {
		const { registrations, todos } = setup();
		todos.routes.add({
			method: "GET",
			path: "/items/:id",
			...route({ auth: "public" }),
		} as never);
		todos.routes.add({
			method: "GET",
			path: "/items/export",
			...route({ auth: "public" }),
		} as never);
		expect(
			registrations.match(TODOS, "GET", ["items", "export"])?.route.path,
		).toBe("/items/export");
		expect(registrations.match(TODOS, "GET", ["items", "9"])?.route.path).toBe(
			"/items/:id",
		);
	});

	it("refuses an unknown method, a conflicting shape and a malformed path", () => {
		const { todos } = setup();
		todos.routes.add({
			method: "GET",
			path: "/items/:id",
			...route(),
		} as never);
		expect(() =>
			todos.routes.add({
				method: "GET",
				path: "/items/:key",
				...route(),
			} as never),
		).toThrow("conflicts with /items/:id");
		expect(() =>
			todos.routes.add({
				method: "TRACE" as never,
				path: "/items",
				...route(),
			} as never),
		).toThrow('Unknown HTTP method "TRACE"');
		expect(() =>
			todos.routes.add({ method: "GET", path: "items", ...route() } as never),
		).toThrow(RegistrationError);
	});

	it("takes a raw and a form body with the size of the largest one", () => {
		const { registrations, todos } = setup();
		for (const body of ["raw", "form"]) {
			todos.routes.add({
				method: "POST",
				path: `/${body}`,
				...route({ body, maxBytes: 1 }),
			} as never);
			expect(
				registrations.match(TODOS, "POST", [body])?.route.route,
			).toMatchObject({ body, maxBytes: 1 });
		}
	});

	it.each([
		["GET", { body: "raw", maxBytes: 10 }, "which a GET never has"],
		["POST", { body: "raw" }, "needs the size of its largest body"],
		["POST", { body: "form", maxBytes: 0 }, "needs the size of its largest"],
		["POST", { body: "form", maxBytes: 1.5 }, "needs the size of its largest"],
		["POST", { body: "xml" }, 'has the unknown body "xml"'],
		[
			"GET",
			{ auth: "public", permission: undefined, resource: () => ({}) },
			"names a resource, but no permission",
		],
	])("refuses a %s route with %o", (method, fields, message) => {
		const { todos } = setup();
		expect(() =>
			todos.routes.add({
				method,
				path: "/items",
				...route(fields),
			} as never),
		).toThrow(message);
	});
});

describe("declared actions", () => {
	it("refuses an action its server entry does not declare, and names the ones setup left out", () => {
		const registrations = createRegistrations({
			isActive: () => true,
			recordEvent: async () => undefined,
			signalLive: async () => undefined,
			subscribeEvent: vi.fn(),
			asSystem: <T>(fn: () => T) => fn(),
			enqueue: vi.fn(async () => null),
			cancelQueued: vi.fn(async () => 0),
		});
		const todos = registrations.registrar(TODOS, ["listMine", "add"]);
		todos.actions.define("listMine", action() as never);
		expect(() => todos.actions.define("delete", action() as never)).toThrow(
			'"delete" of builtin:todos is not declared',
		);
		expect(registrations.missingActions(TODOS, ["listMine", "add"])).toEqual([
			"add",
		]);
		todos.actions.define("add", action() as never);
		expect(registrations.missingActions(TODOS, ["listMine", "add"])).toEqual(
			[],
		);
	});

	it("refuses an action that names both a protocol and a meeting type", () => {
		const registrations = createRegistrations({
			isActive: () => true,
			recordEvent: async () => undefined,
			signalLive: async () => undefined,
			subscribeEvent: vi.fn(),
			asSystem: <T>(fn: () => T) => fn(),
			enqueue: vi.fn(async () => null),
			cancelQueued: vi.fn(async () => 0),
		});
		const todos = registrations.registrar(TODOS, ["both"]);
		expect(() =>
			todos.actions.define(
				"both",
				action({ protocol: "protocolId", meetingType: "typeId" }) as never,
			),
		).toThrow(
			'"both" of builtin:todos names both a protocol and a meeting type',
		);
	});
});

describe("events", () => {
	it("names an event <plugin>/<event>, subscribes webhooks to it, and emits it in the given transaction", async () => {
		const { deps, todos } = setup();
		const schema = v.object({ id: v.string() });
		const handle = todos.events.define("task-done", schema);
		expect(deps.subscribeEvent).toHaveBeenCalledWith("builtin:todos/task-done");
		const tx = {} as never;
		await handle.emit(tx, { id: "t1" });
		expect(deps.recordEvent).toHaveBeenCalledExactlyOnceWith(tx, {
			name: "builtin:todos/task-done",
			payload: { id: "t1" },
		});
		await expect(handle.emit(tx, { id: 1 } as never)).rejects.toThrow();
		expect(deps.recordEvent).toHaveBeenCalledOnce();
	});

	it("refuses an invalid name and a second definition of the same event", () => {
		const { todos } = setup();
		const schema = v.object({});
		expect(() => todos.events.define("Task Done", schema)).toThrow(
			RegistrationError,
		);
		todos.events.define("task-done", schema);
		expect(() => todos.events.define("task-done", schema)).toThrow(
			"already defined",
		);
	});
});

describe("jobs", () => {
	it("defines a keyed job named <plugin>/<job> with the default retry policy", async () => {
		const { registrations, todos } = setup();
		const handler = vi.fn(async () => undefined);
		todos.jobs.define("rebuild", handler as never);
		const [definition] = registrations.jobDefinitions();
		expect(definition).toMatchObject({
			name: "builtin:todos/rebuild",
			keyed: true,
			retry: PLUGIN_JOB_RETRY,
		});
		await definition!.handler({ n: 1 }, { id: "x", attempt: 0 });
		expect(handler).toHaveBeenCalledWith({ n: 1 });
	});

	it("runs a job at system level", async () => {
		const { deps, registrations, todos } = setup();
		const order: string[] = [];
		deps.asSystem = (fn) => {
			order.push("system");
			return fn();
		};
		todos.jobs.define("rebuild", (async () => {
			order.push("handler");
		}) as never);
		await registrations.jobDefinitions()[0]!.handler({}, undefined as never);
		expect(order).toEqual(["system", "handler"]);
	});

	it("skips a job whose plugin is not active", async () => {
		const { registrations, todos, deps } = setup();
		const handler = vi.fn(async () => undefined);
		todos.jobs.define("rebuild", handler as never);
		deps.isActive.mockReturnValue(false);
		await registrations
			.jobDefinitions()[0]!
			.handler({}, { id: "x", attempt: 0 });
		expect(handler).not.toHaveBeenCalled();
	});

	it("enqueues its own jobs with the key and the start time, and refuses others", async () => {
		const { deps, todos } = setup();
		todos.jobs.define("rebuild", vi.fn() as never);
		const later = Temporal.Now.instant().add({ seconds: 90 });
		await todos.jobs.enqueue(
			"rebuild",
			{ n: 1 },
			{ key: "k", startAfter: later },
		);
		expect(deps.enqueue).toHaveBeenCalledWith(
			"builtin:todos/rebuild",
			{ n: 1 },
			{ singletonKey: "k", delay: expect.anything() },
		);
		await todos.jobs.enqueue("rebuild", {});
		expect(deps.enqueue).toHaveBeenLastCalledWith(
			"builtin:todos/rebuild",
			{},
			{},
		);
		await expect(todos.jobs.enqueue("other", {})).rejects.toThrow(
			'Job "other" is not defined by builtin:todos',
		);
	});

	it("cancels its own queued jobs under a key, and refuses others", async () => {
		const { deps, todos } = setup();
		todos.jobs.define("rebuild", vi.fn() as never);
		await expect(todos.jobs.cancel("rebuild", { key: "k" })).resolves.toEqual({
			cancelled: 2,
		});
		expect(deps.cancelQueued).toHaveBeenCalledWith(
			"builtin:todos/rebuild",
			"k",
		);
		await expect(todos.jobs.cancel("other", { key: "k" })).rejects.toThrow(
			'Job "other" is not defined by builtin:todos',
		);
	});

	it("refuses an invalid or duplicate job name", () => {
		const { todos } = setup();
		expect(() => todos.jobs.define("Rebuild", vi.fn() as never)).toThrow(
			RegistrationError,
		);
		todos.jobs.define("rebuild", vi.fn() as never);
		expect(() => todos.jobs.define("rebuild", vi.fn() as never)).toThrow(
			"invalid or already registered",
		);
	});
});

describe("forgetting a plugin", () => {
	it("drops its actions, routes, jobs and events, and keeps the others", () => {
		const { registrations, todos, deps } = setup();
		const other = registrations.registrar(OTHER);
		todos.actions.define("listMine", action() as never);
		todos.routes.add({ method: "GET", path: "/items", ...route() } as never);
		todos.jobs.define("rebuild", vi.fn() as never);
		todos.events.define("task-done", v.object({}));
		other.routes.add({ method: "GET", path: "/items", ...route() } as never);
		other.actions.define("listMine", action() as never);
		other.jobs.define("rebuild", vi.fn() as never);
		other.events.define("task-done", v.object({}));
		registrations.forget(TODOS);
		expect(registrations.action(OTHER, "listMine")).toBeDefined();
		expect(registrations.jobDefinitions().map((job) => job.name)).toEqual([
			"builtin:other/rebuild",
		]);
		expect(registrations.action(TODOS, "listMine")).toBeUndefined();
		expect(registrations.match(TODOS, "GET", ["items"])).toBeUndefined();
		expect(registrations.match(OTHER, "GET", ["items"])).toBeDefined();
		// The same names may be registered again after a forget.
		todos.events.define("task-done", v.object({}));
		expect(deps.subscribeEvent).toHaveBeenCalledTimes(3);
	});
});

describe("sitemap sources", () => {
	const source = (id: string) => ({
		id,
		count: async () => 0,
		list: async () => [],
	});

	it("keeps the sources of active plugins only and refuses bad or duplicate ids", () => {
		const { registrations, todos } = setup([TODOS]);
		const other = registrations.registrar(OTHER);
		todos.sitemap.register(source("pages"));
		other.sitemap.register(source("pages"));
		expect(registrations.sitemapSources().map((e) => e.plugin)).toEqual([
			TODOS,
		]);
		expect(() => todos.sitemap.register(source("pages"))).toThrow(
			"already registered",
		);
		expect(() => todos.sitemap.register(source("Bad id"))).toThrow(
			"lowercase letters",
		);
	});

	it("drops a plugin's sources when it is forgotten", () => {
		const { registrations, todos } = setup();
		todos.sitemap.register(source("pages"));
		registrations.registrar(OTHER).sitemap.register(source("pages"));
		registrations.forget(TODOS);
		expect(registrations.sitemapSources().map((e) => e.plugin)).toEqual([
			OTHER,
		]);
	});
});

describe("identity handlers", () => {
	const handler = async () => "P-1";

	it("answer for an active plugin only, refuse a second handler, and are dropped when forgotten", async () => {
		const { registrations, todos } = setup([TODOS]);
		expect(registrations.identityAssignOf(TODOS)).toBeUndefined();
		todos.identity.assign(handler);
		expect(registrations.identityAssignOf(TODOS)).toBe(handler);
		expect(await registrations.identityAssignOf(TODOS)?.({} as never)).toBe(
			"P-1",
		);
		expect(() => todos.identity.assign(handler)).toThrow("twice");
		expect(registrations.identityAssignOf(OTHER)).toBeUndefined();
		registrations.registrar(OTHER).identity.assign(handler);
		expect(registrations.identityAssignOf(OTHER)).toBeUndefined();
		registrations.forget(TODOS);
		expect(registrations.identityAssignOf(TODOS)).toBeUndefined();
	});
});

describe("availability predicates", () => {
	const predicate = () => true;

	it("keys each predicate by its plugin, answer for active plugins only and are dropped when forgotten", () => {
		const { registrations, todos } = setup([TODOS]);
		expect(registrations.availabilityPredicates()).toEqual([]);
		todos.availability.define("jobs", predicate);
		registrations.registrar(OTHER).availability.define("jobs", predicate);
		expect(registrations.availabilityPredicates()).toEqual([
			{ key: `${TODOS}/jobs`, plugin: TODOS, predicate },
		]);
		expect(() => todos.availability.define("jobs", predicate)).toThrow("twice");
		registrations.forget(TODOS);
		expect(registrations.availabilityPredicates()).toEqual([]);
	});

	it("refuses a name that is not a lowercase word", () => {
		const { todos } = setup([TODOS]);
		expect(() => todos.availability.define("Jobs", predicate)).toThrow(
			"not a lowercase name",
		);
		expect(() => todos.availability.define("", predicate)).toThrow(
			"not a lowercase name",
		);
	});
});

describe("views", () => {
	it("keeps the loader of each plugin and block type while the plugin runs, and refuses a second one", () => {
		const { deps, registrations, todos } = setup();
		const definition = { load: async () => [] };
		const other = { load: async () => [] };
		todos.views.define("todos", definition);
		registrations.registrar(OTHER).views.define("todos", other);
		expect(registrations.view(TODOS, "todos")).toBe(definition);
		expect(registrations.view(TODOS, "note")).toBeUndefined();
		expect(() => todos.views.define("todos", definition)).toThrow("twice");
		deps.isActive.mockReturnValueOnce(false);
		expect(registrations.view(TODOS, "todos")).toBeUndefined();
		expect(registrations.view(TODOS, "todos")).toBe(definition);
		registrations.forget(TODOS);
		expect(registrations.view(TODOS, "todos")).toBeUndefined();
		expect(registrations.view(OTHER, "todos")).toBe(other);
	});
});

describe("live topics", () => {
	const TX = {} as never;
	const definition = {
		params: v.object({ id: v.string(), deep: v.optional(v.unknown()) }),
		allow: () => true,
	} as never;

	it("finds a topic by its full name while its plugin runs", () => {
		const { deps, registrations, todos } = setup();
		todos.live.define("item", definition);
		registrations.registrar(OTHER).live.define("item", definition);
		const found = { plugin: TODOS, topic: `${TODOS}/item`, definition };
		expect(registrations.liveTopic(`${TODOS}/item`)).toEqual(found);
		expect(registrations.surfaces(TODOS).live).toEqual([found]);
		expect(registrations.liveTopic(`${TODOS}/list`)).toBeUndefined();
		deps.isActive.mockReturnValueOnce(false);
		expect(registrations.liveTopic(`${TODOS}/item`)).toBeUndefined();
		registrations.forget(TODOS);
		expect(registrations.liveTopic(`${TODOS}/item`)).toBeUndefined();
		expect(registrations.liveTopic(`${OTHER}/item`)).toBeDefined();
	});

	it("refuses a name that is not lowercase, and one that is taken", () => {
		const { todos } = setup();
		todos.live.define("item", definition);
		expect(() => todos.live.define("item", definition)).toThrow("already");
		expect(() => todos.live.define("Item", definition)).toThrow("lowercase");
	});

	it("signals a change in the plugin's transaction, with params that fit the topic", async () => {
		const { deps, todos } = setup();
		todos.live.define("item", definition);
		await todos.live.notify(TX, "item", { id: "a" });
		expect(deps.signalLive).toHaveBeenCalledExactlyOnceWith(
			TX,
			liveKey(`${TODOS}/item`, { id: "a" }),
		);
		await expect(todos.live.notify(TX, "list", {})).rejects.toThrow(
			"not defined",
		);
		await expect(todos.live.notify(TX, "item", {})).rejects.toThrow(
			v.ValiError,
		);
		await expect(
			todos.live.notify(TX, "item", { id: "a", deep: {} } as never),
		).rejects.toThrow("plain values");
		expect(deps.signalLive).toHaveBeenCalledOnce();
	});
});

describe("datasets", () => {
	const dataset = (overrides: Partial<DatasetDefinition> = {}) =>
		({
			name: "items",
			label: { key: "label" } as never,
			owners: ["person"],
			schemaVersion: 1,
			schema: v.object({}),
			list: async () => ({ refs: [] }),
			export: async () => [],
			...overrides,
		}) as DatasetDefinition;

	it("keys each dataset by its plugin, lists the active plugins' only and drops them when forgotten", () => {
		const { registrations, todos } = setup([TODOS]);
		const items = dataset();
		todos.datasets.register(items);
		registrations.registrar(OTHER).datasets.register(dataset());
		expect(registrations.datasets()).toEqual([
			{ key: `${TODOS}/items`, plugin: TODOS, definition: items },
		]);
		expect(registrations.dataset(`${TODOS}/items`)?.definition).toBe(items);
		expect(registrations.dataset(`${OTHER}/items`)).toBeUndefined();
		expect(registrations.dataset(`${TODOS}/missing`)).toBeUndefined();
		expect(() => todos.datasets.register(dataset())).toThrow("twice");
		registrations.forget(TODOS);
		expect(registrations.datasets()).toEqual([]);
		expect(registrations.dataset(`${OTHER}/items`)).toBeUndefined();
	});

	it.each([
		[{ name: "Items" }, "not a lowercase name"],
		[{ owners: [] }, "names no owner kind"],
		[{ owners: ["group"] }, "unknown owner kind"],
		[{ owners: ["person", "person"] }, "owner kind twice"],
		[{ schemaVersion: 0 }, "not a positive integer"],
		[{ schemaVersion: 1.5 }, "not a positive integer"],
		[
			{ purge: { effect: "archive", run: async () => [] } },
			"unknown purge effect",
		],
		[
			{
				owners: ["protocol"],
				purge: { effect: "forget", run: async () => [] },
			},
			"forgets without the owner kind person",
		],
	])("refuses a definition with %o", (overrides, message) => {
		const { todos } = setup([TODOS]);
		expect(() =>
			todos.datasets.register(dataset(overrides as Partial<DatasetDefinition>)),
		).toThrow(message);
	});

	it("accepts each purge effect, and forget with the owner kind person", () => {
		const { registrations, todos } = setup([TODOS]);
		todos.datasets.register(
			dataset({ purge: { effect: "forget", run: async () => [] } }),
		);
		todos.datasets.register(
			dataset({
				name: "other",
				owners: ["protocol", "meetingType"],
				purge: { effect: "delete", run: async () => [] },
			}),
		);
		expect(registrations.datasets().map((entry) => entry.key)).toEqual([
			`${TODOS}/items`,
			`${TODOS}/other`,
		]);
	});
});

describe("active routes", () => {
	it("lists the routes of the active plugins only", () => {
		const { registrations, todos } = setup([TODOS]);
		todos.routes.add({
			method: "GET",
			path: "/items/:id",
			...route(),
		} as never);
		registrations
			.registrar(OTHER)
			.routes.add({ method: "GET", path: "/items", ...route() } as never);
		expect(registrations.activeRoutes().map((r) => r.plugin)).toEqual([TODOS]);
	});
});
