/*
 * The plugin registry: from the installed manifests and the set the admin wants enabled,
 * it works out which plugins can run, in which order, and why the others cannot. `resolvePlugins`
 * is pure; `PluginRegistry` applies a resolution to the instance's permission registry.
 *
 * - Order: topological over required and (satisfied) optional dependencies, ties by id.
 * - Required dependency missing, out of range or not running: the plugin is blocked with the reason,
 *   and so are its dependants (cascade).
 * - Optional dependency out of range: treated as absent for that plugin, with a warning.
 * - Recommended dependency: never blocks; absent or disabled gives a suggestion, out of range a
 *   "needs update" hint.
 * - A dependency cycle blocks every plugin on it and names it.
 * - Two plugins claiming the same permission, syntax registration or route path: the one later in
 *   the order is blocked and names the claim and the other plugin.
 * - Permission implications are validated by building the permission registry with the plugin
 *: a cycle or a `type ⇒ global` implication blocks the plugin. An unknown source
 *   never blocks; one that an enabled owner does not register is a warning.
 */
import type { PluginId } from "../plugin/id.ts";
import {
	type PluginManifest,
	syntaxContributions,
} from "../plugin/manifest.ts";
import { isValidVersion, satisfiesRange } from "../plugin/version.ts";
import {
	buildRegistry,
	type PermissionRegistry,
	PermissionRegistryError,
	type PermissionSet,
} from "./permissions.ts";

/** An installed plugin: its manifest, and the page paths its client entry registers (`ctx.ui.route`). */
export interface InstalledPlugin {
	manifest: PluginManifest;
	/** Full paths, e.g. `/x/builtin/todos/list`; two plugins claiming one path conflict. */
	routes?: readonly string[];
}

export type DependencyKind = "required" | "optional" | "recommended";

/** Why a plugin cannot run. */
export type BlockReason =
	| { code: "missing-dependency"; dependency: PluginId; range: string }
	| {
			code: "version-mismatch";
			dependency: PluginId;
			range: string;
			found: string;
	  }
	| {
			code: "dependency-unavailable";
			dependency: PluginId;
			/** `disabled` by the admin, or `blocked` itself. */
			because: "disabled" | "blocked";
	  }
	| { code: "cycle"; cycle: PluginId[] }
	| {
			code: "conflict";
			kind: "permission" | "syntax" | "route";
			claim: string;
			with: PluginId;
	  }
	| { code: "permissions"; message: string };

/** Something an admin should see on a plugin that runs. */
export type PluginWarning =
	| {
			code: "optional-version-mismatch";
			dependency: PluginId;
			range: string;
			found: string;
	  }
	| { code: "unknown-implication-source"; target: string; source: string };

/** A suggestion, not a requirement. */
export type PluginHint =
	| { code: "recommended-not-enabled"; dependency: PluginId; range: string }
	| { code: "recommended-not-installed"; dependency: PluginId; range: string }
	| {
			code: "needs-update";
			dependency: PluginId;
			range: string;
			found: string;
	  };

export type PluginState =
	| { status: "enabled"; warnings: PluginWarning[]; hints: PluginHint[] }
	| { status: "disabled" }
	| { status: "blocked"; reasons: BlockReason[] };

export interface Resolution {
	/** The plugins that run, dependencies first. */
	order: PluginId[];
	/** Every installed plugin. */
	states: ReadonlyMap<PluginId, PluginState>;
	/** The permission registry with the enabled plugins. */
	permissions: PermissionRegistry;
}

export interface ResolveOptions {
	/** The permission declarations that are always present (core's), validated against first. */
	base?: readonly PermissionSet[];
}

/** An English description of a reason, for logs and errors. The admin UI uses its own messages. */
export function describeBlockReason(reason: BlockReason): string {
	switch (reason.code) {
		case "missing-dependency":
			return `requires ${reason.dependency} ${reason.range}, which is not installed`;
		case "version-mismatch":
			return `requires ${reason.dependency} ${reason.range}, but ${reason.found} is installed`;
		case "dependency-unavailable":
			return `requires ${reason.dependency}, which is ${reason.because}`;
		case "cycle":
			return `is part of a dependency cycle: ${reason.cycle.join(" → ")}`;
		case "conflict":
			return `conflicts with ${reason.with} over the ${reason.kind} ${reason.claim}`;
		case "permissions":
			return reason.message;
	}
}

function dependencies(
	manifest: PluginManifest,
	kind: DependencyKind,
): [PluginId, string][] {
	return Object.entries(manifest.dependencies?.[kind] ?? {}) as [
		PluginId,
		string,
	][];
}

/** The claims a plugin makes that no other plugin may make too. */
function claims(plugin: InstalledPlugin): {
	kind: "permission" | "syntax" | "route";
	key: string;
}[] {
	const { manifest } = plugin;
	const result: { kind: "permission" | "syntax" | "route"; key: string }[] = [];
	for (const permission of manifest.permissions ?? []) {
		result.push({ kind: "permission", key: permission.id });
	}
	for (const syntax of syntaxContributions(manifest)) {
		for (const lang of [syntax.lang, ...(syntax.aliases ?? [])]) {
			if (lang) result.push({ kind: "syntax", key: `block ${lang}` });
		}
		const abbreviation = syntax.abbreviation;
		if (abbreviation) {
			for (const name of [
				abbreviation.name ?? syntax.lang,
				...(abbreviation.aliases ?? []),
			]) {
				if (name) result.push({ kind: "syntax", key: `abbreviation ${name}` });
			}
		}
		for (const state of syntax.checkboxStates ?? []) {
			result.push({ kind: "syntax", key: `checkbox state [${state.char}]` });
		}
		for (const { trigger } of syntax.inlineTriggers ?? []) {
			result.push({ kind: "syntax", key: `inline trigger ${trigger}` });
		}
		// An `attach` binds a namespace another plugin owns; it does not claim it.
		if (syntax.identity && !syntax.identity.attach) {
			result.push({
				kind: "syntax",
				key: `identity namespace ${syntax.identity.namespace}`,
			});
		}
		for (const rule of syntax.lintRules ?? []) {
			result.push({ kind: "syntax", key: `lint rule ${rule.id}` });
		}
	}
	for (const path of plugin.routes ?? []) {
		result.push({ kind: "route", key: path });
	}
	return result;
}

/** The plugins in `live` ordered dependencies first, ties by id. `null` if they contain a cycle. */
export function topologicalOrder(
	live: ReadonlySet<PluginId>,
	edges: ReadonlyMap<PluginId, ReadonlySet<PluginId>>,
): PluginId[] | null {
	const remaining = new Map<PluginId, Set<PluginId>>();
	for (const id of live) {
		remaining.set(
			id,
			new Set([...edges.get(id)!].filter((dep) => live.has(dep))),
		);
	}
	const order: PluginId[] = [];
	while (remaining.size > 0) {
		const ready = [...remaining]
			.filter(([, deps]) => deps.size === 0)
			.map(([id]) => id)
			.sort();
		if (ready.length === 0) return null;
		const next = ready[0]!;
		order.push(next);
		remaining.delete(next);
		for (const deps of remaining.values()) deps.delete(next);
	}
	return order;
}

/** The strongly connected components with more than one member, each with one cycle through it. */
function findCycles(
	live: ReadonlySet<PluginId>,
	edges: ReadonlyMap<PluginId, ReadonlySet<PluginId>>,
): { members: Set<PluginId>; cycle: PluginId[] }[] {
	const next = (id: PluginId) =>
		[...edges.get(id)!].filter((dep) => live.has(dep)).sort();
	let counter = 0;
	const index = new Map<PluginId, number>();
	const low = new Map<PluginId, number>();
	const stack: PluginId[] = [];
	const onStack = new Set<PluginId>();
	const components: Set<PluginId>[] = [];
	const visit = (id: PluginId): void => {
		index.set(id, counter);
		low.set(id, counter);
		counter++;
		stack.push(id);
		onStack.add(id);
		for (const dep of next(id)) {
			if (!index.has(dep)) {
				visit(dep);
				low.set(id, Math.min(low.get(id)!, low.get(dep)!));
			} else if (onStack.has(dep)) {
				low.set(id, Math.min(low.get(id)!, index.get(dep)!));
			}
		}
		if (low.get(id) === index.get(id)) {
			const members = new Set<PluginId>();
			let member: PluginId;
			do {
				member = stack.pop()!;
				onStack.delete(member);
				members.add(member);
			} while (member !== id);
			components.push(members);
		}
	};
	for (const id of [...live].sort()) if (!index.has(id)) visit(id);

	return components
		.filter((members) => members.size > 1)
		.map((members) => {
			// The cycle through the smallest id: follow edges inside the component until it closes.
			const start = [...members].sort()[0]!;
			const path = [start];
			const seen = new Map([[start, 0]]);
			for (;;) {
				const here = path.at(-1)!;
				const step = next(here).find((dep) => members.has(dep))!;
				const at = seen.get(step);
				if (at !== undefined) {
					return { members, cycle: [...path.slice(at), step] };
				}
				seen.set(step, path.length);
				path.push(step);
			}
		});
}

/**
 * Works out which of the `requested` plugins run. A requested id that is not installed is
 * ignored. Throws only for a programming error (two installed plugins with one id).
 */
export function resolvePlugins(
	installed: readonly InstalledPlugin[],
	requested: ReadonlySet<PluginId>,
	options: ResolveOptions = {},
): Resolution {
	const base = options.base ?? [];
	const plugins = new Map<PluginId, InstalledPlugin>();
	for (const plugin of installed) {
		if (plugins.has(plugin.manifest.id)) {
			throw new Error(`Plugin ${plugin.manifest.id} is installed twice`);
		}
		plugins.set(plugin.manifest.id, plugin);
	}

	const blocked = new Map<PluginId, BlockReason[]>();
	const live = (): Set<PluginId> =>
		new Set(
			[...plugins.keys()].filter((id) => requested.has(id) && !blocked.has(id)),
		);
	const block = (id: PluginId, reason: BlockReason): boolean => {
		blocked.set(id, [...(blocked.get(id) ?? []), reason]);
		return true;
	};
	/** Whether `dependency` is installed at a version inside `range`. */
	const satisfied = (dependency: PluginId, range: string): boolean => {
		const found = plugins.get(dependency)?.manifest.version;
		return found !== undefined && satisfiesRange(found, range);
	};
	/** The graph of dependencies that order and cycles use: required, and optional if satisfied. */
	const edgesOf = (): Map<PluginId, Set<PluginId>> => {
		const edges = new Map<PluginId, Set<PluginId>>();
		for (const [id, { manifest }] of plugins) {
			const deps = new Set<PluginId>();
			for (const [dep] of dependencies(manifest, "required")) deps.add(dep);
			for (const [dep, range] of dependencies(manifest, "optional")) {
				if (satisfied(dep, range)) deps.add(dep);
			}
			edges.set(id, deps);
		}
		return edges;
	};
	const edges = edgesOf();

	let permissions = buildRegistry(base);
	for (let changed = true; changed;) {
		changed = false;

		// Required dependencies, which cascades because the live set shrinks.
		const running = live();
		for (const id of running) {
			for (const [dep, range] of dependencies(
				plugins.get(id)!.manifest,
				"required",
			)) {
				const found = plugins.get(dep)?.manifest.version;
				if (found === undefined) {
					changed = block(id, {
						code: "missing-dependency",
						dependency: dep,
						range,
					});
				} else if (!satisfiesRange(found, range)) {
					changed = block(id, {
						code: "version-mismatch",
						dependency: dep,
						range,
						found,
					});
				} else if (!running.has(dep) || blocked.has(dep)) {
					changed = block(id, {
						code: "dependency-unavailable",
						dependency: dep,
						because: blocked.has(dep) ? "blocked" : "disabled",
					});
				}
			}
		}
		if (changed) continue;

		for (const { members, cycle } of findCycles(running, edges)) {
			for (const id of members) block(id, { code: "cycle", cycle });
			changed = true;
		}
		if (changed) continue;

		// Conflicts and permission implications, one plugin at a time in startup order, so the
		// plugin that comes later is the one that cannot start.
		const owners = new Map<string, PluginId>();
		const accepted: PermissionSet[] = [...base];
		for (const id of topologicalOrder(running, edges)!) {
			const plugin = plugins.get(id)!;
			const clash = claims(plugin).find(({ kind, key }) =>
				owners.has(`${kind} ${key}`),
			);
			if (clash) {
				changed = block(id, {
					code: "conflict",
					kind: clash.kind,
					claim: clash.key,
					with: owners.get(`${clash.kind} ${clash.key}`)!,
				});
				continue;
			}
			const set = { owner: id, permissions: plugin.manifest.permissions ?? [] };
			try {
				permissions = buildRegistry([...accepted, set]);
			} catch (error) {
				if (!(error instanceof PermissionRegistryError)) throw error;
				changed = block(id, { code: "permissions", message: error.message });
				continue;
			}
			accepted.push(set);
			for (const { kind, key } of claims(plugin)) {
				owners.set(`${kind} ${key}`, id);
			}
		}
		if (!changed) permissions = buildRegistry(accepted);
	}

	const running = live();
	const states = new Map<PluginId, PluginState>();
	for (const [id, { manifest }] of plugins) {
		const reasons = blocked.get(id);
		if (reasons) {
			states.set(id, { status: "blocked", reasons });
			continue;
		}
		if (!running.has(id)) {
			states.set(id, { status: "disabled" });
			continue;
		}
		const warnings: PluginWarning[] = [];
		const hints: PluginHint[] = [];
		for (const [dep, range] of dependencies(manifest, "optional")) {
			const found = plugins.get(dep)?.manifest.version;
			if (found !== undefined && !satisfiesRange(found, range)) {
				warnings.push({
					code: "optional-version-mismatch",
					dependency: dep,
					range,
					found,
				});
			}
		}
		for (const warning of permissions.warnings) {
			if (warning.owner === id) {
				warnings.push({
					code: "unknown-implication-source",
					target: warning.target,
					source: warning.source,
				});
			}
		}
		for (const [dep, range] of dependencies(manifest, "recommended")) {
			const found = plugins.get(dep)?.manifest.version;
			if (found === undefined) {
				hints.push({
					code: "recommended-not-installed",
					dependency: dep,
					range,
				});
			} else if (!satisfiesRange(found, range)) {
				hints.push({ code: "needs-update", dependency: dep, range, found });
			} else if (!running.has(dep)) {
				hints.push({ code: "recommended-not-enabled", dependency: dep, range });
			}
		}
		states.set(id, { status: "enabled", warnings, hints });
	}

	return {
		order: topologicalOrder(running, edges)!,
		states,
		permissions,
	};
}

/**
 * The instance's view of the installed plugins. `apply` resolves the set the admin wants enabled
 * and hands the enabled plugins' permissions to `rebuildPermissions` (in the app,
 * `rebuildPermissionRegistry`), so `can` sees the new closure. Every instance calls it with the
 * same set whenever a plugin is enabled or disabled.
 */
/** The registry's warnings as the log writes them: the message first, then the details. */
export function registryWarnings(log: {
	warn(details: object, message: string): void;
}): (message: string, details: object) => void {
	return (message, details) => log.warn(details, message);
}

export class PluginRegistry {
	#resolution: Resolution | undefined;

	constructor(
		readonly installed: readonly InstalledPlugin[],
		private readonly deps: {
			base: readonly PermissionSet[];
			rebuildPermissions(plugins: readonly PermissionSet[]): unknown;
			warn?(message: string, details: object): void;
		},
	) {
		for (const { manifest } of installed) {
			if (!isValidVersion(manifest.version)) {
				throw new Error(`Plugin ${manifest.id} has an invalid version`);
			}
		}
	}

	get resolution(): Resolution {
		if (!this.#resolution)
			throw new Error("The plugin registry was not applied");
		return this.#resolution;
	}

	/** The resolution of `requested`, without applying it (an admin's preview of a change). */
	resolve(requested: ReadonlySet<PluginId>): Resolution {
		return resolvePlugins(this.installed, requested, { base: this.deps.base });
	}

	apply(requested: ReadonlySet<PluginId>): Resolution {
		const resolution = this.resolve(requested);
		const byId = new Map(this.installed.map((p) => [p.manifest.id, p]));
		this.deps.rebuildPermissions(
			resolution.order.map((id) => ({
				owner: id,
				permissions: byId.get(id)!.manifest.permissions ?? [],
			})),
		);
		for (const [id, state] of resolution.states) {
			if (state.status === "blocked") {
				this.deps.warn?.(`Plugin ${id} cannot run`, {
					reasons: state.reasons.map(describeBlockReason),
				});
			}
		}
		this.#resolution = resolution;
		return resolution;
	}
}
