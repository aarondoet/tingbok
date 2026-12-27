/*
 * The conformance checks against stand-in hosts: each check's pass and failure branches, without a
 * database (the integration test runs the same checks against PostgreSQL).
 */
import type { RegisteredPermission } from "../runtime/permissions.ts";
import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import { satisfiesRange } from "../plugin/version.ts";
import type {
	DependencyKind,
	PluginHint,
	PluginState,
	PluginWarning,
	BlockReason,
} from "../runtime/registry.ts";
import { conformanceChecks } from "./conformance.ts";
import type {
	LogEntry,
	TestDatabaseConfig,
	TestHost,
	TestPlugin,
} from "./host.ts";

const { createTestHost } = vi.hoisted(() => ({ createTestHost: vi.fn() }));
vi.mock("./host.ts", () => ({ createTestHost }));

const APP = "fixture:app" as PluginId;
const LIB = "fixture:lib" as PluginId;
const database = () => ({}) as TestDatabaseConfig;

/** A plugin with the given dependency of one kind, or none. */
function app(
	kind?: DependencyKind,
	range = "^1.0.0",
	extra: Partial<PluginManifest> = {},
): TestPlugin {
	const dependencies = kind ? { [kind]: { [LIB]: range } } : undefined;
	return {
		manifest: {
			id: APP,
			version: "1.0.0",
			dependencies,
			...extra,
		} as PluginManifest,
	};
}

const lib = (version = "1.2.0"): TestPlugin => ({
	manifest: { id: LIB, version } as PluginManifest,
});

/** The states the resolver gives: a required dependency outside its range blocks the plugin. */
function mirror(plugins: readonly TestPlugin[]): Map<PluginId, PluginState> {
	const states = new Map<PluginId, PluginState>();
	for (const plugin of plugins) {
		const reasons: BlockReason[] = [];
		const warnings: PluginWarning[] = [];
		const hints: PluginHint[] = [];
		for (const kind of ["required", "optional", "recommended"] as const) {
			for (const [dependency, range] of Object.entries(
				plugin.manifest.dependencies?.[kind] ?? {},
			)) {
				const found = plugins.find((p) => p.manifest.id === dependency)
					?.manifest.version;
				const ok = found !== undefined && satisfiesRange(found, range);
				const id = dependency as PluginId;
				if (kind === "required" && !ok) {
					reasons.push({
						code: "version-mismatch",
						dependency: id,
						range,
						found: found ?? "",
					});
				}
				if (kind === "optional" && found !== undefined && !ok) {
					warnings.push({
						code: "optional-version-mismatch",
						dependency: id,
						range,
						found,
					});
				}
				if (kind === "recommended" && found !== undefined && !ok) {
					hints.push({ code: "needs-update", dependency: id, range, found });
				}
			}
		}
		states.set(
			plugin.manifest.id,
			reasons.length > 0
				? { status: "blocked", reasons }
				: { status: "enabled", warnings, hints },
		);
	}
	return states;
}

type FakeParts = {
	states?: Map<PluginId, PluginState>;
	order?: PluginId[];
	failures?: Map<PluginId, string>;
	permissions?: RegisteredPermission[];
	permissionWarnings?: { owner: string; target: string; source: string }[];
	logs?: LogEntry[];
	/** The hook points the plugins' setups defined. */
	defined?: string[];
	/** The block types the plugin loads the views of. */
	views?: string[];
	execute?: (query: unknown) => Promise<unknown>;
	reprovision?: () => Promise<{ applied: number; version: number }>;
	deliverEvents?: () => Promise<void>;
};

/** A stand-in host; every part it does not set behaves as a host that passes the checks. */
function fakeHost(parts: FakeParts = {}): TestHost {
	const execute = parts.execute ?? (async () => []);
	return {
		resolution: {
			states: parts.states ?? new Map(),
			permissions: {
				all: () => parts.permissions ?? [],
				warnings: parts.permissionWarnings ?? [],
				get: () => undefined,
			},
			order: parts.order ?? [],
		},
		order: parts.order ?? [],
		failures: parts.failures ?? new Map(),
		logs: parts.logs ?? [],
		hooks: {
			defined: (point: string) => (parts.defined ?? []).includes(point),
		},
		surfaces: () => ({
			views: (parts.views ?? []).map((lang) => ({ lang })),
		}),
		db: () => ({ execute }),
		admin: { unsafe: async () => [] },
		reprovision:
			parts.reprovision ?? (async () => ({ applied: 0, version: 1 })),
		deliverEvents: parts.deliverEvents ?? (async () => undefined),
		access: () => ({ get: () => undefined }),
		close: async () => undefined,
	} as unknown as TestHost;
}

/** Makes every host the checks create be `host`. */
function hostsAre(
	parts: FakeParts | ((plugins: readonly TestPlugin[]) => FakeParts),
) {
	createTestHost.mockImplementation(
		async ({ plugins }: { plugins: TestPlugin[] }) =>
			fakeHost(typeof parts === "function" ? parts(plugins) : parts),
	);
}

function optionsFor(plugins: TestPlugin[], id: PluginId = APP) {
	return { plugins, id, database };
}

/** Runs the one check whose name starts with `prefix`. */
async function runCheck(
	plugins: TestPlugin[],
	prefix: string,
	id: PluginId = APP,
): Promise<void> {
	const check = conformanceChecks(optionsFor(plugins, id)).find((c) =>
		c.name.startsWith(prefix),
	);
	if (!check) throw new Error(`no check starts with ${prefix}`);
	await check.run();
}

describe("the list of checks", () => {
	it("has one check for each declared dependency, of every kind", () => {
		const plugin: TestPlugin = {
			manifest: {
				id: APP,
				version: "1.0.0",
				dependencies: {
					required: { [LIB]: "^1.0.0" },
					optional: { "fixture:opt": "^1.0.0" },
					recommended: { "fixture:rec": "^1.0.0" },
				},
			} as unknown as PluginManifest,
		};
		const names = conformanceChecks(optionsFor([plugin])).map((c) => c.name);
		expect(names).toContain(
			"behaves for required fixture:lib ^1.0.0 below, inside and above its range",
		);
		expect(names).toContain(
			"behaves for optional fixture:opt ^1.0.0 below, inside and above its range",
		);
		expect(names).toContain(
			"behaves for recommended fixture:rec ^1.0.0 below, inside and above its range",
		);
	});

	it("refuses a plugin that is not among the plugins of the checks", () => {
		expect(() => conformanceChecks(optionsFor([], APP))).toThrow(
			"The plugin fixture:app is not among the plugins of the checks",
		);
	});
});

describe("the manifest and the run", () => {
	it("fails an invalid manifest", async () => {
		const plugin: TestPlugin = {
			manifest: { id: "not valid" } as unknown as PluginManifest,
		};
		await expect(
			runCheck([plugin], "has a valid manifest", "not valid" as PluginId),
		).rejects.toThrow();
	});

	it("names the blocking reasons of a plugin that does not run", async () => {
		hostsAre({
			states: new Map([
				[
					APP,
					{ status: "blocked", reasons: [{ code: "cycle", cycle: [APP] }] },
				],
			]),
		});
		await expect(
			runCheck([app()], "resolves its dependencies"),
		).rejects.toThrow('should run, but it is [{"code":"cycle"');
	});

	it("names a disabled plugin", async () => {
		hostsAre({ states: new Map([[APP, { status: "disabled" }]]) });
		await expect(
			runCheck([app()], "resolves its dependencies"),
		).rejects.toThrow("should run, but it is disabled");
	});

	it("fails a plugin the host does not know", async () => {
		hostsAre({ states: new Map() });
		await expect(
			runCheck([app()], "resolves its dependencies"),
		).rejects.toThrow("fixture:app is not among the installed plugins");
	});

	it("fails a plugin whose setup or provisioning failed", async () => {
		hostsAre({ failures: new Map([[APP, "the migrations failed"]]) });
		await expect(runCheck([app()], "migrates idempotently")).rejects.toThrow(
			"fixture:app must be provisioned, but: the migrations failed",
		);
	});
});

describe("permissions", () => {
	it("fails when a declared permission is not registered", async () => {
		const plugin = app(undefined, "^1.0.0", {
			permissions: [{ id: "greet", label: "x" }],
		} as unknown as Partial<PluginManifest>);
		hostsAre({
			states: new Map([[APP, { status: "enabled", warnings: [], hints: [] }]]),
		});
		await expect(
			runCheck([plugin], "declares its permissions"),
		).rejects.toThrow("every declared permission is registered");
	});

	it("fails when the registry warns about the plugin's permissions", async () => {
		hostsAre({
			states: new Map([[APP, { status: "enabled", warnings: [], hints: [] }]]),
			permissionWarnings: [
				{ owner: APP, target: "fixture:app.x", source: "core:missing" },
			],
		});
		await expect(runCheck([app()], "declares its permissions")).rejects.toThrow(
			"the permission warnings of the plugin",
		);
	});
});

describe("hook points", () => {
	const plugin = app(undefined, "^1.0.0", {
		hookPoints: [{ name: "saved" }, { name: "gone" }],
	});

	it("passes when setup defines every declared point", async () => {
		hostsAre({ defined: [`${APP}/saved`, `${APP}/gone`] });
		await runCheck([plugin], "defines every hook point");
	});

	it("fails for a declared point that setup does not define", async () => {
		hostsAre({ defined: [`${APP}/saved`] });
		await expect(
			runCheck([plugin], "defines every hook point"),
		).rejects.toThrow("declared hook points that setup does not define");
	});
});

describe("block views", () => {
	const plugin = app(undefined, "^1.0.0", {
		syntax: [{ lang: "poll", aliases: ["vote"] }, { lang: "motion" }],
	});

	it("passes loaders of the plugin's own block types and their aliases", async () => {
		hostsAre({ views: ["poll", "vote"] });
		await runCheck([plugin], "loads views only");
	});

	it("fails a loader of a block type the manifest does not declare", async () => {
		hostsAre({ views: ["poll", "pol"] });
		await expect(runCheck([plugin], "loads views only")).rejects.toThrow(
			"that the manifest does not declare",
		);
	});
});

describe("dependency versions", () => {
	const RANGE = "^1.0.0";

	it("passes a required dependency that blocks the plugin outside its range", async () => {
		const plugins = [app("required"), lib()];
		hostsAre((all) => ({ states: mirror(all) }));
		await expect(
			runCheck(plugins, `behaves for required ${LIB} ${RANGE}`),
		).resolves.toBeUndefined();
	});

	it("fails a required dependency outside its range that does not block the plugin", async () => {
		hostsAre({
			states: new Map([[APP, { status: "enabled", warnings: [], hints: [] }]]),
		});
		await expect(
			runCheck(
				[app("required"), lib()],
				`behaves for required ${LIB} ${RANGE}`,
			),
		).rejects.toThrow("should be blocked");
	});

	it("fails a block that does not name the version mismatch", async () => {
		// Blocked only outside the range, with no reason named.
		hostsAre((all) => {
			const version = all.find((p) => p.manifest.id === LIB)!.manifest.version;
			const state: PluginState = satisfiesRange(version, RANGE)
				? { status: "enabled", warnings: [], hints: [] }
				: { status: "blocked", reasons: [] };
			return { states: new Map([[APP, state]]) };
		});
		await expect(
			runCheck(
				[app("required"), lib()],
				`behaves for required ${LIB} ${RANGE}`,
			),
		).rejects.toThrow("should name the version mismatch");
	});

	it("passes an optional dependency that warns only outside its range", async () => {
		hostsAre((all) => ({ states: mirror(all) }));
		await expect(
			runCheck(
				[app("optional"), lib()],
				`behaves for optional ${LIB} ${RANGE}`,
			),
		).resolves.toBeUndefined();
	});

	it("fails an optional dependency outside its range without a warning", async () => {
		hostsAre({
			states: new Map([[APP, { status: "enabled", warnings: [], hints: [] }]]),
		});
		await expect(
			runCheck(
				[app("optional"), lib()],
				`behaves for optional ${LIB} ${RANGE}`,
			),
		).rejects.toThrow("the optional warning");
	});

	it("passes a recommended dependency that hints only outside its range", async () => {
		hostsAre((all) => ({ states: mirror(all) }));
		await expect(
			runCheck(
				[app("recommended"), lib()],
				`behaves for recommended ${LIB} ${RANGE}`,
			),
		).resolves.toBeUndefined();
	});

	it("fails a recommended dependency outside its range without a hint", async () => {
		hostsAre({
			states: new Map([[APP, { status: "enabled", warnings: [], hints: [] }]]),
		});
		await expect(
			runCheck(
				[app("recommended"), lib()],
				`behaves for recommended ${LIB} ${RANGE}`,
			),
		).rejects.toThrow("the recommended hint");
	});

	it("fails a plugin that is not among the checks' plugins as a dependency", async () => {
		hostsAre((all) => ({ states: mirror(all) }));
		await expect(
			runCheck([app("required")], `behaves for required ${LIB} ${RANGE}`),
		).rejects.toThrow("is not among the plugins of the checks");
	});

	it("fails a range that no candidate version satisfies", async () => {
		await expect(
			runCheck(
				[app("required", "^100.0.0"), lib()],
				`behaves for required ${LIB} ^100.0.0`,
			),
		).rejects.toThrow("No candidate version satisfies the range ^100.0.0");
	});

	it("checks only the inside version of a range that has no versions outside it", async () => {
		hostsAre((all) => ({ states: mirror(all) }));
		await expect(
			runCheck([app("required", "*"), lib()], `behaves for required ${LIB} *`),
		).resolves.toBeUndefined();
	});
});

describe("database isolation", () => {
	const plugins = [app(), lib()];

	it("passes when the plugin's role is refused everywhere but its own outbox", async () => {
		hostsAre({
			order: [APP, LIB],
			execute: async (query) => {
				if (JSON.stringify(query).includes("INSERT")) return [];
				// The driver wraps the database error; the code sits on its cause.
				throw Object.assign(new Error("denied"), { cause: { code: "42501" } });
			},
		});
		await expect(
			runCheck(plugins, "isolates its database"),
		).resolves.toBeUndefined();
	});

	it("fails when the role reads a core table", async () => {
		hostsAre({ order: [APP], execute: async () => [{ secret: "x" }] });
		await expect(runCheck(plugins, "isolates its database")).rejects.toThrow(
			"a core table should be refused by its privileges",
		);
	});

	it("fails when the refusal has another code", async () => {
		hostsAre({
			order: [APP],
			execute: async () => {
				throw Object.assign(new Error("gone"), { code: "42P01" });
			},
		});
		await expect(runCheck(plugins, "isolates its database")).rejects.toThrow(
			"should be refused",
		);
	});

	it("fails when the error carries no code at all", async () => {
		hostsAre({
			order: [APP],
			execute: async () => {
				throw "not a database error";
			},
		});
		await expect(runCheck(plugins, "isolates its database")).rejects.toThrow(
			"should be refused",
		);
	});

	it("fails when the role can write to a table of another plugin", async () => {
		hostsAre({
			order: [APP, LIB],
			execute: async (query) => {
				if (JSON.stringify(query).includes("INSERT")) return [];
				if (JSON.stringify(query).includes("conformance_probe")) return [];
				throw Object.assign(new Error("denied"), { code: "42501" });
			},
		});
		await expect(runCheck(plugins, "isolates its database")).rejects.toThrow(
			"a table of another plugin (fixture:lib) should be refused",
		);
	});

	it("fails when a plugin that is not provisioned is checked", async () => {
		hostsAre({ failures: new Map([[APP, "down"]]) });
		await expect(runCheck(plugins, "isolates its database")).rejects.toThrow(
			"must be provisioned",
		);
	});
});

describe("migrations, events and undeclared reads", () => {
	it("fails when a second provisioning applies migrations", async () => {
		hostsAre({ reprovision: async () => ({ applied: 2, version: 2 }) });
		await expect(runCheck([app()], "migrates idempotently")).rejects.toThrow(
			"migrations applied again",
		);
	});

	it("redelivers the events of the host", async () => {
		const deliverEvents = vi.fn(async () => undefined);
		hostsAre({ deliverEvents });
		await runCheck([app()], "redelivers its events");
		expect(deliverEvents).toHaveBeenCalledTimes(2);
	});

	it("passes when nothing the plugin does not declare runs", async () => {
		hostsAre({ order: [APP] });
		await expect(runCheck([app()], "reports a read")).resolves.toBeUndefined();
	});

	it("fails when a read of an undeclared plugin is not reported", async () => {
		hostsAre({ order: [APP, LIB] });
		await expect(runCheck([app(), lib()], "reports a read")).rejects.toThrow(
			`a read of ${LIB} should be reported`,
		);
	});

	it("passes when the read of an undeclared plugin is reported, and skips lines without details", async () => {
		hostsAre({
			order: [APP, LIB],
			logs: [
				{ level: "info", details: undefined, message: "unrelated" },
				{
					level: "warn",
					details: { consumer: APP, plugin: LIB },
					message: "reported",
				},
			],
		});
		await expect(
			runCheck([app(), lib()], "reports a read"),
		).resolves.toBeUndefined();
	});

	it("does not accept a warning about another plugin", async () => {
		hostsAre({
			order: [APP, LIB],
			logs: [{ level: "warn", details: undefined, message: "unrelated" }],
		});
		await expect(runCheck([app(), lib()], "reports a read")).rejects.toThrow(
			"should be reported",
		);
	});
});
