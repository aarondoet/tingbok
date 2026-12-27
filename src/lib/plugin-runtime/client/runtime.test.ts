import {
	defineClient,
	type I18nKey,
	type PluginManifest,
} from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { Availability } from "./availability.svelte.ts";
import type { AnyComponent } from "@tingbok/plugin-sdk/client";
import { type LoadedClientPlugin, ClientRuntime } from "./runtime.ts";

/** A component stand-in: the runtime only stores components, it never renders them here. */
const page = (name: string) => ({ name }) as unknown as AnyComponent;
const label = (text: string) => (() => text) as unknown as I18nKey;

function manifest(
	id: string,
	version: string,
	dependencies?: PluginManifest["dependencies"],
): PluginManifest {
	return { id, version, dependencies } as unknown as PluginManifest;
}

function plugin(
	id: string,
	version: string,
	setup?: Parameters<typeof defineClient>[0],
	dependencies?: PluginManifest["dependencies"],
): LoadedClientPlugin {
	return {
		id: id as LoadedClientPlugin["id"],
		version,
		manifest: manifest(id, version, dependencies),
		entry: setup ? defineClient(setup) : undefined,
	};
}

describe("slots", () => {
	it("orders entries by their order and keeps the registration order for ties", () => {
		const a = page("a");
		const b = page("b");
		const c = page("c");
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", a, { order: 5 });
				ctx.ui.slot("nav.main", b);
			}),
			plugin("builtin:two", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", c);
			}),
		]);
		expect(runtime.slots("nav.main").map((entry) => entry.component)).toEqual([
			b,
			c,
			a,
		]);
		expect(runtime.slots("nav.main")[0]!.plugin).toBe("builtin:one");
	});

	it("keeps the when predicate of each entry for the caller to evaluate", () => {
		const when = () => false;
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.slot("public.header", page("a"), { when });
			}),
		]);
		expect(runtime.slots("public.header")[0]!.when).toBe(when);
		expect(runtime.slots("dashboard.widget")).toEqual([]);
	});

	it("maps settings panels and dashboard widgets to their slots", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.settingsPanel("admin", page("admin"));
				ctx.ui.settingsPanel("user", page("user"));
				ctx.ui.dashboardWidget(page("widget"), { order: 2 });
				ctx.ui.dashboardWidget(page("plain"));
			}),
		]);
		expect(runtime.slots("settings.admin")).toHaveLength(1);
		expect(runtime.slots("settings.user")).toHaveLength(1);
		expect(
			runtime.slots("dashboard.widget").map((entry) => entry.order),
		).toEqual([0, 2]);
	});
});

describe("custom settings widgets", () => {
	it("registers the control of a widget in its slot and lists the widget names", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.settingWidget("people-group", page("picker") as never);
			}),
		]);
		expect(runtime.slots("settings.widget:people-group")).toHaveLength(1);
		expect(runtime.settingWidgets()).toEqual(["people-group"]);
		expect(new ClientRuntime([]).settingWidgets()).toEqual([]);
	});
});

describe("plugins that contribute nothing", () => {
	it("contributes nothing when it is not among the enabled plugins", () => {
		const runtime = new ClientRuntime([]);
		expect(runtime.slots("nav.main")).toEqual([]);
		expect(runtime.access(undefined).version("builtin:one")).toBeUndefined();
	});

	it("runs a plugin without a client entry, which contributes nothing but its version", () => {
		const runtime = new ClientRuntime([plugin("builtin:bare", "1.2.0")]);
		expect(runtime.access(undefined).version("builtin:bare")).toBe("1.2.0");
		expect(runtime.access(undefined).get("builtin:bare")).toBeUndefined();
		expect(runtime.failures).toEqual([]);
	});

	it("drops everything a plugin staged when its entry throws", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:broken", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", page("a"));
				ctx.ui.route("/page", page("p"));
				throw new Error("boom");
			}),
		]);
		expect(runtime.slots("nav.main")).toEqual([]);
		expect(runtime.match(["builtin", "broken", "page"])).toBeUndefined();
		expect(runtime.access(undefined).version("builtin:broken")).toBeUndefined();
		expect(runtime.failures).toEqual([
			{ plugin: "builtin:broken", reason: "boom" },
		]);
	});

	it("reports an entry that throws a non-error value", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:odd", "1.0.0", () => {
				throw "plain";
			}),
		]);
		expect(runtime.failures).toEqual([
			{ plugin: "builtin:odd", reason: "plain" },
		]);
	});

	it("refuses an asynchronous entry", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:async", "1.0.0", async () => undefined),
		]);
		expect(runtime.failures).toEqual([
			{
				plugin: "builtin:async",
				reason: "A client entry must register synchronously",
			},
		]);
		expect(runtime.access(undefined).version("builtin:async")).toBeUndefined();
	});

	it("refuses a page path that another page of the plugin already claims", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.route("/tasks/:id", page("a"));
				ctx.ui.route("/tasks/:other", page("b"));
			}),
		]);
		expect(runtime.failures).toEqual([
			{
				plugin: "builtin:one",
				reason: 'The page path "/tasks/:other" is already claimed',
			},
		]);
		expect(runtime.match(["builtin", "one", "tasks", "3"])).toBeUndefined();
	});

	it("refuses a page path that is malformed", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.route("tasks", page("a"));
			}),
		]);
		expect(runtime.failures[0]!.reason).toBe(
			'A page path starts with "/": "tasks"',
		);
	});
});

describe("pages", () => {
	it("matches the plugin's own path and passes its parameters", () => {
		const home = page("home");
		const task = page("task");
		const runtime = new ClientRuntime([
			plugin("builtin:todos", "1.0.0", (ctx) => {
				ctx.ui.route("/", home, { public: true, title: label("Todos") });
				ctx.ui.route("/tasks/:id", task);
			}),
		]);
		expect(runtime.match(["builtin", "todos"])).toEqual({
			plugin: "builtin:todos",
			page: home,
			params: {},
			public: true,
			title: expect.any(Function),
		});
		expect(runtime.match(["builtin", "todos", "tasks", "7"])).toEqual({
			plugin: "builtin:todos",
			page: task,
			params: { id: "7" },
			public: false,
			title: undefined,
		});
		expect(runtime.match(["builtin", "other"])).toBeUndefined();
		expect(runtime.match(["builtin", "todos", "tasks"])).toBeUndefined();
	});

	it("prefers the match with more literal segments", () => {
		const param = page("param");
		const literal = page("literal");
		const runtime = new ClientRuntime([
			plugin("builtin:todos", "1.0.0", (ctx) => {
				ctx.ui.route("/tasks/:id", param);
				ctx.ui.route("/tasks/new", literal);
			}),
		]);
		expect(runtime.match(["builtin", "todos", "tasks", "new"])!.page).toBe(
			literal,
		);
		expect(runtime.match(["builtin", "todos", "tasks", "4"])!.page).toBe(param);
	});

	it("keeps the more specific match when a less specific one is registered later", () => {
		const specific = page("specific");
		const runtime = new ClientRuntime([
			plugin("builtin:todos", "1.0.0", (ctx) => {
				ctx.ui.route("/tasks/:id", specific);
				ctx.ui.route("/:kind/:id", page("general"));
			}),
		]);
		expect(runtime.match(["builtin", "todos", "tasks", "4"])!.page).toBe(
			specific,
		);
	});

	it("keeps the first of two equally specific matches", () => {
		const first = page("first");
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.route("/a", first);
			}),
			plugin("builtin:two", "1.0.0", (ctx) => {
				ctx.ui.route("/a", page("second"));
			}),
		]);
		expect(runtime.match(["builtin", "one", "a"])!.page).toBe(first);
	});
});

describe("overrides, navigation, renderers and editor extensions", () => {
	it("lists the overrides of a key in plugin order", () => {
		const a = page("a");
		const b = page("b");
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) =>
				ctx.ui.override("ProtocolHeader", a),
			),
			plugin("builtin:two", "1.0.0", (ctx) =>
				ctx.ui.override("ProtocolHeader", b),
			),
		]);
		expect(runtime.overrides("ProtocolHeader")).toEqual([
			{ plugin: "builtin:one", component: a },
			{ plugin: "builtin:two", component: b },
		]);
		expect(runtime.overrides("ProtocolCard")).toEqual([]);
	});

	it("orders navigation entries and keeps their conditions", () => {
		const when = () => true;
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.navItem({
					label: label("Late"),
					href: "/x/builtin/one/late",
					order: 9,
				});
				ctx.ui.navItem({
					label: label("Early"),
					href: "/x/builtin/one/early",
					icon: "star",
					when,
				});
			}),
		]);
		const [first, second] = runtime.navigation();
		expect(first!.href).toBe("/x/builtin/one/early");
		expect(first!.icon).toBe("star");
		expect(first!.when).toBe(when);
		expect(second!.href).toBe("/x/builtin/one/late");
	});

	it("uses the last renderer registered for a language", () => {
		const first = page("first");
		const second = page("second");
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => ctx.ui.render("de", first)),
			plugin("builtin:two", "1.0.0", (ctx) => ctx.ui.render("de", second)),
		]);
		expect(runtime.renderer("de")).toEqual({
			plugin: "builtin:two",
			component: second,
		});
		expect(runtime.renderer("en")).toBeUndefined();
	});

	it("uses the last view registered for a language, also when a later plugin replaces the renderer only", () => {
		const view = page("view");
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) =>
				ctx.ui.render("de", page("first"), { view }),
			),
			plugin("builtin:two", "1.0.0", (ctx) =>
				ctx.ui.render("de", page("second")),
			),
		]);
		expect(runtime.view("de")).toEqual({
			plugin: "builtin:one",
			component: view,
		});
		expect(runtime.view("en")).toBeUndefined();
	});

	it("collects editor extensions with their plugin", () => {
		const extension = { visual: async () => ({ default: () => ({}) }) };
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) =>
				ctx.ui.editor.extension(extension),
			),
		]);
		expect(runtime.editorExtensions()).toEqual([
			{ plugin: "builtin:one", extension },
		]);
	});

	it("gives a field the control of the last plugin that names it", () => {
		const [a, b, c] = [page("a"), page("b"), page("c")];
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.editor.fieldWidget("todo", "due", a);
				ctx.ui.editor.fieldWidget("todo", "remind", b);
			}),
			plugin("builtin:two", "1.0.0", (ctx) =>
				ctx.ui.editor.fieldWidget("todo", "due", c),
			),
		]);
		expect(runtime.fieldWidget("todo", "due")).toEqual({
			plugin: "builtin:two",
			component: c,
		});
		expect(runtime.fieldWidget("todo", "remind")).toEqual({
			plugin: "builtin:one",
			component: b,
		});
		expect(runtime.fieldWidget("todo", "status")).toBeUndefined();
		expect(runtime.fieldWidget("motion", "due")).toBeUndefined();
	});
});

describe("exports and versions", () => {
	// The export is a string here, not a component: the runtime does not look inside it. The cast
	// keeps the test independent of the typed client exports the SDK tests augment.
	const exporter = plugin(
		"builtin:calendar",
		"1.3.4",
		() => ({ CalendarPicker: "picker" }) as never,
	);

	it("returns a plugin's exports and reports its version", () => {
		const runtime = new ClientRuntime([exporter]);
		const access = runtime.access(undefined);
		expect(access.get("builtin:calendar")).toEqual({
			CalendarPicker: "picker",
		});
		expect(access.version("builtin:calendar")).toBe("1.3.4");
		expect(access.satisfies("builtin:calendar", "^1.0.0")).toBe(true);
		expect(access.satisfies("builtin:calendar", "^2.0.0")).toBe(false);
		expect(access.satisfies("builtin:absent", "*")).toBe(false);
	});

	it("returns undefined for an absent plugin", () => {
		const runtime = new ClientRuntime([exporter]);
		expect(runtime.access(undefined).get("builtin:other")).toBeUndefined();
		expect(runtime.access(undefined).version("builtin:other")).toBeUndefined();
	});

	it("returns undefined for a plugin whose entry returns nothing", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:quiet", "1.0.0", () => undefined),
		]);
		expect(runtime.access(undefined).get("builtin:quiet")).toBeUndefined();
	});

	it("applies an explicit range", () => {
		const runtime = new ClientRuntime([exporter]);
		const access = runtime.access(undefined);
		expect(
			access.get("builtin:calendar", { version: "^1.3.4 || ^2.0.0" }),
		).toBeDefined();
		expect(
			access.get("builtin:calendar", { version: "^2.0.0" }),
		).toBeUndefined();
	});

	it("accepts any version with true, null or *", () => {
		const runtime = new ClientRuntime([
			exporter,
			plugin("builtin:consumer", "1.0.0", undefined, {
				required: { "builtin:calendar": "^9.0.0" },
			}),
		]);
		const access = runtime.access("builtin:consumer");
		expect(access.get("builtin:calendar", { version: true })).toBeDefined();
		expect(access.get("builtin:calendar", { version: null })).toBeDefined();
		expect(access.get("builtin:calendar", { version: "*" })).toBeDefined();
	});

	it("uses the range the consumer declares when none is given", () => {
		const runtime = new ClientRuntime([
			exporter,
			plugin("builtin:strict", "1.0.0", undefined, {
				required: { "builtin:calendar": "^2.0.0" },
			}),
			plugin("builtin:lenient", "1.0.0", undefined, {
				optional: { "builtin:calendar": "^1.0.0" },
			}),
			plugin("builtin:hinted", "1.0.0", undefined, {
				recommended: { "builtin:calendar": "^1.3.0" },
			}),
		]);
		expect(
			runtime.access("builtin:strict").get("builtin:calendar"),
		).toBeUndefined();
		expect(
			runtime.access("builtin:lenient").get("builtin:calendar"),
		).toBeDefined();
		expect(
			runtime.access("builtin:hinted").get("builtin:calendar"),
		).toBeDefined();
	});

	it("accepts any version for a consumer that declares nothing about the plugin", () => {
		const runtime = new ClientRuntime([
			exporter,
			plugin("builtin:consumer", "1.0.0", undefined, {}),
			plugin("builtin:bare-consumer", "1.0.0"),
		]);
		expect(
			runtime.access("builtin:consumer").get("builtin:calendar"),
		).toBeDefined();
		expect(
			runtime.access("builtin:bare-consumer").get("builtin:calendar"),
		).toBeDefined();
	});

	it("gives a component of a plugin the exports of a plugin it consumes", () => {
		const consumer = plugin("builtin:todos", "1.0.0", (ctx) => {
			ctx.ui.navItem({ label: label("Todos"), href: "/x/builtin/todos" });
		});
		const runtime = new ClientRuntime([exporter, consumer]);
		expect(runtime.access("builtin:todos").version("builtin:calendar")).toBe(
			"1.3.4",
		);
	});

	it("reads a plugin's own availability answers from the store, reactively", () => {
		const availability = new Availability({
			"builtin:one/jobs": true,
			"builtin:two/jobs": false,
		});
		let jobs: (() => boolean) | undefined;
		let other: (() => boolean) | undefined;
		new ClientRuntime(
			[
				plugin("builtin:one", "1.0.0", (ctx) => {
					jobs = ctx.availability("jobs");
					other = ctx.availability("unknown");
				}),
				plugin("builtin:two", "1.0.0"),
			],
			undefined,
			availability,
		);
		expect(jobs!()).toBe(true);
		expect(other!()).toBe(false);
		availability.set({ "builtin:one/jobs": false });
		expect(jobs!()).toBe(false);
	});
});

describe("reads of undeclared plugins", () => {
	const exporter = plugin(
		"builtin:calendar",
		"1.0.0",
		() => ({ Picker: "picker" }) as never,
	);
	const reader = plugin("builtin:reader", "1.0.0", undefined, {
		required: { "builtin:calendar": "^1.0.0" },
	});
	const stranger = plugin("builtin:stranger", "1.0.0");

	it("reports a read of a plugin the consumer does not declare, once per pair", () => {
		const reads: [string, string][] = [];
		const runtime = new ClientRuntime(
			[exporter, reader, stranger],
			undefined,
			undefined,
			{ undeclaredRead: (consumer, id) => reads.push([consumer, id]) },
		);
		const access = runtime.access("builtin:stranger");
		expect(access.get("builtin:calendar")).toBeDefined();
		expect(access.get("builtin:calendar")).toBeDefined();
		expect(reads).toEqual([["builtin:stranger", "builtin:calendar"]]);
	});

	it("does not report a declared plugin, the consumer itself, or a host component", () => {
		const reads: string[] = [];
		const runtime = new ClientRuntime(
			[exporter, reader],
			undefined,
			undefined,
			{ undeclaredRead: (_consumer, id) => reads.push(id) },
		);
		runtime.access("builtin:reader").get("builtin:calendar");
		runtime.access("builtin:reader").get("builtin:reader");
		runtime.access(undefined).get("builtin:calendar");
		expect(reads).toEqual([]);
	});

	it("reads an undeclared plugin as before, and works without a reporter", () => {
		const runtime = new ClientRuntime([exporter, stranger]);
		expect(runtime.access("builtin:stranger").get("builtin:calendar")).toEqual({
			Picker: "picker",
		});
	});
});

describe("slots and components of plugins", () => {
	const Added = (() => {}) as never;
	const owner = (version = "1.2.0"): LoadedClientPlugin => ({
		...plugin("acme:budget", version),
		manifest: {
			id: "acme:budget",
			version,
			slots: [{ name: "entry.actions" }],
			components: [{ name: "EntryRow" }],
		} as unknown as PluginManifest,
	});
	const adder = (range?: string) =>
		plugin(
			"acme:charts",
			"1.0.0",
			({ ui }) => {
				ui.slot("acme:budget/entry.actions" as never, Added);
				ui.override("acme:budget/EntryRow" as never, Added);
			},
			range === undefined ? undefined : { optional: { "acme:budget": range } },
		);
	const added = (plugins: LoadedClientPlugin[]) => {
		const runtime = new ClientRuntime(plugins);
		return [
			runtime.slots("acme:budget/entry.actions").length,
			runtime.overrides("acme:budget/EntryRow").length,
		];
	};

	it("takes what others add, also from a plugin that starts first", () => {
		expect(added([owner(), adder("^1.0.0")])).toEqual([1, 1]);
		expect(added([adder(), owner()])).toEqual([1, 1]);
	});

	it("leaves out what was written for another version, and what belongs to a disabled plugin", () => {
		expect(added([owner("2.0.0"), adder("^1.0.0")])).toEqual([0, 0]);
		expect(added([adder("^1.0.0")])).toEqual([0, 0]);
	});

	it("reports each name the owner does not declare once, whoever uses it", () => {
		const reported: unknown[] = [];
		const runtime = new ClientRuntime(
			[
				owner(),
				plugin("acme:charts", "1.0.0", ({ ui }) => {
					ui.slot("acme:budget/entry.action" as never, Added);
					ui.slot("acme:budget/entry.actions" as never, Added);
					ui.slot("acme:missing/entry" as never, Added);
					ui.slot("nav.main", Added);
					ui.override("acme:budget/Row" as never, Added);
				}),
			],
			undefined,
			undefined,
			{ undeclaredName: (...args) => reported.push(args) },
		);
		runtime.slots("acme:budget/entry.action");
		runtime.slots("acme:budget/entry.end");
		runtime.overrides("ProtocolRow");
		expect(reported).toEqual([
			["acme:budget", "slot", "entry.action"],
			["acme:budget", "component", "Row"],
			["acme:budget", "slot", "entry.end"],
		]);
	});

	it("works without reports", () => {
		const runtime = new ClientRuntime([owner()]);
		expect(runtime.slots("acme:budget/entry.end")).toEqual([]);
	});
});
