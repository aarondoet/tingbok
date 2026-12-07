import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import type { I18nKey } from "../i18n/types.ts";
import type { PermissionSet } from "./permissions.ts";
import {
	describeBlockReason,
	type InstalledPlugin,
	PluginRegistry,
	registryWarnings,
	resolvePlugins,
	topologicalOrder,
} from "./registry.ts";

const label = (() => "label") as unknown as I18nKey;

type Options = {
	version?: string;
	required?: Record<string, string>;
	optional?: Record<string, string>;
	recommended?: Record<string, string>;
	permissions?: PluginManifest["permissions"];
	syntax?: PluginManifest["syntax"];
	routes?: string[];
};

function plugin(id: string, options: Options = {}): InstalledPlugin {
	return {
		manifest: {
			id: id as PluginId,
			version: options.version ?? "1.0.0",
			apiVersion: "^1.0.0",
			title: label,
			description: label,
			dependencies: {
				required: options.required,
				optional: options.optional,
				recommended: options.recommended,
			},
			permissions: options.permissions,
			syntax: options.syntax,
		},
		routes: options.routes,
	};
}

const ids = (...list: string[]) => new Set(list) as ReadonlySet<PluginId>;
const perm = (
	id: string,
	impliedBy?: string[],
	scope: "global" | "type" = "global",
) =>
	({
		id,
		scope,
		label,
		impliedBy,
	}) as unknown as NonNullable<PluginManifest["permissions"]>[number];

const core: PermissionSet = {
	owner: "core",
	permissions: [
		{
			id: "core:protocol.edit",
			scope: "type",
			label,
		} as never,
		{ id: "core:global.thing", scope: "global", label } as never,
	],
};

function reasons(
	resolution: ReturnType<typeof resolvePlugins>,
	id: string,
): unknown {
	const state = resolution.states.get(id as PluginId)!;
	return state.status === "blocked" ? state.reasons : state.status;
}

describe("ordering", () => {
	it("orders a diamond dependencies first, ties by id", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:d", { required: { "x:b": "*", "x:c": "*" } }),
				plugin("x:c", { required: { "x:a": "*" } }),
				plugin("x:b", { required: { "x:a": "*" } }),
				plugin("x:a"),
			],
			ids("x:a", "x:b", "x:c", "x:d"),
		);
		expect(resolution.order).toEqual(["x:a", "x:b", "x:c", "x:d"]);
	});

	it("orders an optional dependency first only when it runs and satisfies", () => {
		const installed = [
			plugin("x:a", { optional: { "x:z": "^1.0.0" } }),
			plugin("x:z"),
		];
		expect(resolvePlugins(installed, ids("x:a", "x:z")).order).toEqual([
			"x:z",
			"x:a",
		]);
		expect(resolvePlugins(installed, ids("x:a")).order).toEqual(["x:a"]);
	});

	it("ignores requested ids that are not installed", () => {
		const resolution = resolvePlugins([plugin("x:a")], ids("x:a", "x:ghost"));
		expect(resolution.order).toEqual(["x:a"]);
		expect(resolution.states.size).toBe(1);
	});

	it("rejects a plugin installed twice", () => {
		expect(() =>
			resolvePlugins([plugin("x:a"), plugin("x:a")], ids("x:a")),
		).toThrow("installed twice");
	});

	it("leaves plugins nobody enabled disabled", () => {
		const resolution = resolvePlugins([plugin("x:a")], ids());
		expect(resolution.states.get("x:a" as PluginId)).toEqual({
			status: "disabled",
		});
		expect(resolution.order).toEqual([]);
	});
});

describe("required dependencies", () => {
	it("blocks on a missing dependency", () => {
		const resolution = resolvePlugins(
			[plugin("x:a", { required: { "x:b": "^1.0.0" } })],
			ids("x:a"),
		);
		expect(reasons(resolution, "x:a")).toEqual([
			{ code: "missing-dependency", dependency: "x:b", range: "^1.0.0" },
		]);
	});

	it.each([
		["below", "0.9.0", false],
		["at the lower bound", "1.0.0", true],
		["inside", "1.5.2", true],
		["above", "2.0.0", false],
		["a pre-release of an allowed version", "1.5.0-beta.1", false],
		["a pre-release the range names", "1.2.3-beta.1", true],
	])("range ^1.0.0 with %s (%s)", (name, version, ok) => {
		const range =
			name === "a pre-release the range names" ? "^1.2.3-beta.0" : "^1.0.0";
		const resolution = resolvePlugins(
			[
				plugin("x:a", { required: { "x:b": range } }),
				plugin("x:b", { version }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.states.get("x:a" as PluginId)!.status).toBe(
			ok ? "enabled" : "blocked",
		);
		if (!ok) {
			expect(reasons(resolution, "x:a")).toEqual([
				{ code: "version-mismatch", dependency: "x:b", range, found: version },
			]);
		}
	});

	it("supports || ranges", () => {
		const range = "^1.0.0 || ^3.0.0";
		const run = (version: string) =>
			resolvePlugins(
				[
					plugin("x:a", { required: { "x:b": range } }),
					plugin("x:b", { version }),
				],
				ids("x:a", "x:b"),
			).states.get("x:a" as PluginId)!.status;
		expect([run("1.2.0"), run("2.0.0"), run("3.1.0")]).toEqual([
			"enabled",
			"blocked",
			"enabled",
		]);
	});

	it("blocks a dependant of a dependency the admin did not enable", () => {
		const resolution = resolvePlugins(
			[plugin("x:a", { required: { "x:b": "*" } }), plugin("x:b")],
			ids("x:a"),
		);
		expect(reasons(resolution, "x:a")).toEqual([
			{
				code: "dependency-unavailable",
				dependency: "x:b",
				because: "disabled",
			},
		]);
		expect(reasons(resolution, "x:b")).toBe("disabled");
	});

	it("cascades a missing dependency through the chain", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { required: { "x:b": "*" } }),
				plugin("x:b", { required: { "x:c": "*" } }),
				plugin("x:c", { required: { "x:gone": "*" } }),
				plugin("x:free"),
			],
			ids("x:a", "x:b", "x:c", "x:free"),
		);
		expect(reasons(resolution, "x:c")).toEqual([
			{ code: "missing-dependency", dependency: "x:gone", range: "*" },
		]);
		expect(reasons(resolution, "x:b")).toEqual([
			{ code: "dependency-unavailable", dependency: "x:c", because: "blocked" },
		]);
		expect(reasons(resolution, "x:a")).toEqual([
			{ code: "dependency-unavailable", dependency: "x:b", because: "blocked" },
		]);
		expect(resolution.order).toEqual(["x:free"]);
	});

	it("cascades disabling a plugin", () => {
		const installed = [
			plugin("x:a", { required: { "x:b": "*" } }),
			plugin("x:b"),
		];
		expect(resolvePlugins(installed, ids("x:a", "x:b")).order).toEqual([
			"x:b",
			"x:a",
		]);
		expect(resolvePlugins(installed, ids("x:a")).order).toEqual([]);
	});
});

describe("optional and recommended dependencies", () => {
	it("treats an out-of-range optional dependency as absent, with a warning", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { optional: { "x:b": "^2.0.0" } }),
				plugin("x:b", { version: "1.0.0" }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.states.get("x:a" as PluginId)).toEqual({
			status: "enabled",
			hints: [],
			warnings: [
				{
					code: "optional-version-mismatch",
					dependency: "x:b",
					range: "^2.0.0",
					found: "1.0.0",
				},
			],
		});
		expect(resolution.order).toEqual(["x:a", "x:b"]);
	});

	it("does not warn about an optional dependency that is not installed", () => {
		const resolution = resolvePlugins(
			[plugin("x:a", { optional: { "x:b": "*" } })],
			ids("x:a"),
		);
		expect(resolution.states.get("x:a" as PluginId)).toMatchObject({
			status: "enabled",
			warnings: [],
		});
	});

	it("hints at recommended plugins that are missing, off or old", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", {
					recommended: {
						"x:missing": "*",
						"x:off": "^1.0.0",
						"x:old": "^2.0.0",
						"x:on": "^1.0.0",
					},
				}),
				plugin("x:off"),
				plugin("x:old"),
				plugin("x:on"),
			],
			ids("x:a", "x:old", "x:on"),
		);
		expect(resolution.states.get("x:a" as PluginId)).toMatchObject({
			status: "enabled",
			hints: [
				{
					code: "recommended-not-installed",
					dependency: "x:missing",
					range: "*",
				},
				{
					code: "recommended-not-enabled",
					dependency: "x:off",
					range: "^1.0.0",
				},
				{
					code: "needs-update",
					dependency: "x:old",
					range: "^2.0.0",
					found: "1.0.0",
				},
			],
		});
	});
});

describe("cycles", () => {
	it("blocks every plugin on a cycle and names it", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { required: { "x:b": "*" } }),
				plugin("x:b", { optional: { "x:c": "*" } }),
				plugin("x:c", { required: { "x:a": "*" } }),
				plugin("x:d", { required: { "x:a": "*" } }),
				plugin("x:ok"),
			],
			ids("x:a", "x:b", "x:c", "x:d", "x:ok"),
		);
		const cycle = { code: "cycle", cycle: ["x:a", "x:b", "x:c", "x:a"] };
		expect(reasons(resolution, "x:a")).toEqual([cycle]);
		expect(reasons(resolution, "x:b")).toEqual([cycle]);
		expect(reasons(resolution, "x:c")).toEqual([cycle]);
		expect(reasons(resolution, "x:d")).toEqual([
			{ code: "dependency-unavailable", dependency: "x:a", because: "blocked" },
		]);
		expect(resolution.order).toEqual(["x:ok"]);
		expect(describeBlockReason(cycle as never)).toBe(
			"is part of a dependency cycle: x:a → x:b → x:c → x:a",
		);
	});

	it("is no cycle when an optional edge is out of range", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { required: { "x:b": "*" } }),
				plugin("x:b", { optional: { "x:a": "^2.0.0" } }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.order).toEqual(["x:b", "x:a"]);
	});

	it("ignores a cycle through a plugin nobody enabled", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { optional: { "x:b": "*" } }),
				plugin("x:b", { optional: { "x:a": "*" } }),
			],
			ids("x:a"),
		);
		expect(resolution.order).toEqual(["x:a"]);
	});
});

describe("conflicts", () => {
	const syntax = (extra: Partial<NonNullable<PluginManifest["syntax"]>>) =>
		extra as PluginManifest["syntax"];

	it.each([
		[
			"a duplicate permission",
			{ permissions: [perm("x:a.same")] },
			{ permissions: [perm("x:a.same")] },
			"permission",
			"x:a.same",
		],
		[
			"a block language",
			{ syntax: syntax({ lang: "motion" }) },
			{ syntax: syntax({ lang: "other", aliases: ["motion"] }) },
			"syntax",
			"block motion",
		],
		[
			"an abbreviation",
			{ syntax: syntax({ abbreviation: { name: "m" } }) },
			{ syntax: syntax({ lang: "q", abbreviation: { aliases: ["m"] } }) },
			"syntax",
			"abbreviation m",
		],
		[
			"a checkbox state",
			{
				syntax: syntax({ checkboxStates: [{ char: "!", status: "s", label }] }),
			},
			{
				syntax: syntax({ checkboxStates: [{ char: "!", status: "t", label }] }),
			},
			"syntax",
			"checkbox state [!]",
		],
		[
			"an inline trigger",
			{
				syntax: syntax({
					inlineTriggers: [
						{
							trigger: "@",
							pattern: /x/,
							toNode: () => ({ type: "t", access: "public" }),
						},
					],
				}),
			},
			{
				syntax: syntax({
					inlineTriggers: [
						{
							trigger: "@",
							pattern: /y/,
							toNode: () => ({ type: "t", access: "public" }),
						},
					],
				}),
			},
			"syntax",
			"inline trigger @",
		],
		[
			"an identity namespace",
			{
				syntax: syntax({
					identity: { namespace: "T", assign: async () => "T1" },
				}),
			},
			{
				syntax: syntax({
					identity: { namespace: "T", assign: async () => "T2" },
				}),
			},
			"syntax",
			"identity namespace T",
		],
		[
			"a lint rule",
			{ syntax: syntax({ lintRules: [{ id: "r/one", level: "warn" }] }) },
			{ syntax: syntax({ lintRules: [{ id: "r/one", level: "warn" }] }) },
			"syntax",
			"lint rule r/one",
		],
		[
			"a route path",
			{ routes: ["/x/p/page"] },
			{ routes: ["/x/p/page"] },
			"route",
			"/x/p/page",
		],
	] as const)(
		"blocks the later plugin over %s",
		(_name, first, second, kind, claim) => {
			const a = plugin("x:a", first as Options);
			const b = plugin("x:b", second as Options);
			// Permissions must live in the owner's namespace to be valid; the conflict check runs first.
			const resolution = resolvePlugins([b, a], ids("x:a", "x:b"));
			expect(reasons(resolution, "x:b")).toEqual([
				{ code: "conflict", kind, claim, with: "x:a" },
			]);
			expect(resolution.order).toEqual(["x:a"]);
		},
	);

	it("does not treat an identity attach as a claim", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", {
					syntax: syntax({
						identity: { namespace: "T", assign: async () => "T1" },
					}),
				}),
				plugin("x:b", {
					required: { "x:a": "*" },
					syntax: syntax({
						identity: {
							namespace: "T",
							assign: async () => "T2",
							attach: { namespace: "T", at: { frontmatter: "tasks" } },
						},
					}),
				}),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.order).toEqual(["x:a", "x:b"]);
	});

	it("does not let a blocked plugin hold a claim", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { required: { "x:gone": "*" }, routes: ["/p"] }),
				plugin("x:b", { routes: ["/p"] }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.order).toEqual(["x:b"]);
	});

	it("lets two plugins claim different things, abbreviations default to the lang", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { syntax: syntax({ lang: "a", abbreviation: {} }) }),
				plugin("x:b", { syntax: syntax({ abbreviation: {} }) }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.order).toEqual(["x:a", "x:b"]);
	});

	it("describes every reason", () => {
		expect(
			[
				{ code: "missing-dependency", dependency: "x:b", range: "^1" },
				{
					code: "version-mismatch",
					dependency: "x:b",
					range: "^1",
					found: "2.0.0",
				},
				{
					code: "dependency-unavailable",
					dependency: "x:b",
					because: "disabled",
				},
				{ code: "conflict", kind: "route", claim: "/p", with: "x:b" },
				{ code: "permissions", message: "bad" },
			].map((reason) => describeBlockReason(reason as never)),
		).toEqual([
			"requires x:b ^1, which is not installed",
			"requires x:b ^1, but 2.0.0 is installed",
			"requires x:b, which is disabled",
			"conflicts with x:b over the route /p",
			"bad",
		]);
	});
});

describe("permission implications", () => {
	it("registers a plugin's permission implied by a core permission", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", {
					permissions: [perm("x:a.edit", ["core:protocol.edit"], "type")],
				}),
			],
			ids("x:a"),
			{ base: [core] },
		);
		expect(
			resolution.permissions
				.get("x:a.edit")!
				.sources.has("core:protocol.edit" as never),
		).toBe(true);
	});

	it("blocks a plugin whose implication closes a cycle and names it", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { permissions: [perm("x:a.one", ["x:b.two"])] }),
				plugin("x:b", { permissions: [perm("x:b.two", ["x:a.one"])] }),
			],
			ids("x:a", "x:b"),
		);
		expect(resolution.order).toEqual(["x:a"]);
		const state = resolution.states.get("x:b" as PluginId)!;
		expect(state).toMatchObject({
			status: "blocked",
			reasons: [{ code: "permissions" }],
		});
		expect(JSON.stringify(state)).toContain("x:a.one ⇒ x:b.two ⇒ x:a.one");
	});

	it("blocks a plugin whose type-scoped source implies a global permission", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", {
					permissions: [perm("x:a.global", ["core:protocol.edit"])],
				}),
			],
			ids("x:a"),
			{ base: [core] },
		);
		expect(resolution.states.get("x:a" as PluginId)!.status).toBe("blocked");
	});

	it("enables a plugin implying from an optional plugin's permission, and grants it once that runs", () => {
		const installed = [
			plugin("x:a", {
				optional: { "x:opt": "*" },
				permissions: [perm("x:a.use", ["x:opt.admin"])],
			}),
			plugin("x:opt", { permissions: [perm("x:opt.admin")] }),
		];
		const without = resolvePlugins(installed, ids("x:a"));
		expect(without.states.get("x:a" as PluginId)).toMatchObject({
			status: "enabled",
			warnings: [],
		});
		expect(without.permissions.get("x:a.use")!.sources.size).toBe(0);

		const withBoth = resolvePlugins(installed, ids("x:a", "x:opt"));
		expect([...withBoth.permissions.get("x:a.use")!.sources]).toEqual([
			"x:opt.admin",
		]);
	});

	it("warns about a source an enabled plugin does not register", () => {
		const resolution = resolvePlugins(
			[
				plugin("x:a", { permissions: [perm("x:a.use", ["x:opt.typo"])] }),
				plugin("x:opt", { permissions: [perm("x:opt.admin")] }),
				plugin("x:c", { permissions: [perm("x:c.use", ["x:opt.typo"])] }),
			],
			ids("x:a", "x:opt"),
		);
		expect(resolution.states.get("x:a" as PluginId)).toMatchObject({
			warnings: [
				{
					code: "unknown-implication-source",
					target: "x:a.use",
					source: "x:opt.typo",
				},
			],
		});
	});

	it("removes the derived grant when the source plugin is disabled", () => {
		const installed = [
			plugin("x:a", { permissions: [perm("x:a.use", ["x:opt.admin"])] }),
			plugin("x:opt", { permissions: [perm("x:opt.admin")] }),
		];
		expect(
			resolvePlugins(installed, ids("x:a", "x:opt")).permissions.get("x:a.use")!
				.sources.size,
		).toBe(1);
		expect(
			resolvePlugins(installed, ids("x:a")).permissions.get("x:a.use")!.sources
				.size,
		).toBe(0);
	});
});

describe("PluginRegistry", () => {
	const installed = [
		plugin("x:a", { permissions: [perm("x:a.use", ["x:opt.admin"])] }),
		plugin("x:opt", { permissions: [perm("x:opt.admin")] }),
		plugin("x:bad", { required: { "x:gone": "*" } }),
	];

	it("hands the enabled plugins' permissions to the rebuild and logs blocked plugins", () => {
		const rebuildPermissions = vi.fn();
		const warn = vi.fn();
		const registry = new PluginRegistry(installed, {
			base: [],
			rebuildPermissions,
			warn,
		});
		expect(() => registry.resolution).toThrow("not applied");
		const resolution = registry.apply(ids("x:a", "x:opt", "x:bad"));
		expect(registry.resolution).toBe(resolution);
		expect(rebuildPermissions).toHaveBeenCalledWith([
			{ owner: "x:a", permissions: installed[0]!.manifest.permissions },
			{ owner: "x:opt", permissions: installed[1]!.manifest.permissions },
		]);
		expect(warn).toHaveBeenCalledWith("Plugin x:bad cannot run", {
			reasons: ["requires x:gone *, which is not installed"],
		});
	});

	it("works without a warn callback and with plugins that declare no permissions", () => {
		const rebuildPermissions = vi.fn();
		const registry = new PluginRegistry(
			[plugin("x:bad", { required: { "x:g": "*" } }), plugin("x:p")],
			{
				base: [],
				rebuildPermissions,
			},
		);
		registry.apply(ids("x:bad", "x:p"));
		expect(rebuildPermissions).toHaveBeenCalledWith([
			{ owner: "x:p", permissions: [] },
		]);
	});

	it("rejects an invalid version", () => {
		expect(
			() =>
				new PluginRegistry([plugin("x:a", { version: "1.4" })], {
					base: [],
					rebuildPermissions: vi.fn(),
				}),
		).toThrow("invalid version");
	});
});

describe("internals", () => {
	it("reports a cycle in the order instead of looping", () => {
		const edges = new Map<PluginId, Set<PluginId>>([
			["x:a", new Set(["x:b"])],
			["x:b", new Set(["x:a"])],
		] as [PluginId, Set<PluginId>][]);
		expect(topologicalOrder(new Set(edges.keys()), edges)).toBeNull();
	});

	it("rethrows an error that is not a permission fault", () => {
		const broken = plugin("x:a", {
			permissions: [{ ...perm("x:a.use"), impliedBy: 5 as never }],
		});
		expect(() => resolvePlugins([broken], ids("x:a"))).toThrow(TypeError);
	});
});

describe("registryWarnings", () => {
	it("writes a warning with its message first and its details second", () => {
		const log = { warn: vi.fn() };
		registryWarnings(log)("Plugin fixture:a cannot run", {
			plugin: "fixture:a",
		});
		expect(log.warn).toHaveBeenCalledWith(
			{ plugin: "fixture:a" },
			"Plugin fixture:a cannot run",
		);
	});
});
