/*
 * The permission registry (SPEC §10.1): every permission core and the enabled plugins register,
 * with its rule and its implications. Built once from the definitions; the transitive closure
 * of the implications is computed here, so that `can` stays synchronous. Rebuilt when a plugin
 * is enabled or disabled (`rebuildPermissionRegistry` in `./index.ts`).
 */
import type {
	PermissionDef as PluginPermissionDef,
	PermissionId,
	PermissionScope,
	Rule,
} from "../plugin/permissions.ts";

/**
 * A permission as core declares it: the manifest's definition, plus where it is checked (the
 * repository paths of the routes and remote functions that check it). The permissions overview shows
 * them; a unit test keeps them complete for core.
 */
export interface PermissionDef extends PluginPermissionDef {
	uses?: readonly string[];
}

/** Who declared a permission: `core`, or a plugin id (`<ns>:<name>`). */
export type Owner = string;

const PERMISSION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const PLUGIN_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/** A registry that cannot be built: a cycle, a `type ⇒ global` implication, a duplicate or a foreign id. */
export class PermissionRegistryError extends Error {
	override name = "PermissionRegistryError";

	constructor(
		message: string,
		/** The owner whose declaration is at fault: `core` fails startup, a plugin is not enabled. */
		readonly owner: Owner,
	) {
		super(message);
	}
}

/** A registered permission with its implications resolved. */
export interface RegisteredPermission {
	id: PermissionId;
	owner: Owner;
	scope: PermissionScope;
	rule: Rule;
	label: PermissionDef["label"];
	/** Where the permission is checked (see `PermissionDef.uses`). */
	uses: readonly string[];
	/** The registered permissions that imply this one directly. */
	impliedBy: readonly PermissionId[];
	/** Every registered permission that implies this one, directly or transitively. */
	sources: ReadonlySet<PermissionId>;
	/** Every registered permission this one implies, directly or transitively. */
	implies: ReadonlySet<PermissionId>;
}

/**
 * An implication whose source is not registered although its owner is present: a `core:` source
 * that core does not register (most likely a typo), or one that an enabled plugin does not
 * register. It grants nothing; logged and shown in the permissions overview.
 */
export interface RegistryWarning {
	/** The owner of the target, who declared the implication. */
	owner: Owner;
	target: PermissionId;
	source: PermissionId;
}

export interface PermissionRegistry {
	get(id: string): RegisteredPermission | undefined;
	all(): readonly RegisteredPermission[];
	readonly warnings: readonly RegistryWarning[];
}

/** One owner's permission declarations. */
export interface PermissionSet {
	owner: Owner;
	permissions: readonly PermissionDef[];
}

/** The owner a permission id belongs to: `core`, or the plugin id before the first dot. */
export function ownerOf(id: string): Owner {
	if (id.startsWith("core:")) return "core";
	const dot = id.indexOf(".");
	return dot === -1 ? id : id.slice(0, dot);
}

/** Rejects a malformed id, or one outside the owner's namespace. */
export function assertOwned(owner: Owner, id: string): void {
	if (!PERMISSION_ID.test(id)) {
		throw new PermissionRegistryError(
			`Invalid permission id "${id}": expected <ns>:<resource>.<action>`,
			owner,
		);
	}
	if (ownerOf(id) !== owner) {
		const namespace = owner === "core" ? "core:" : `${owner}.`;
		throw new PermissionRegistryError(
			`${owner} may not register "${id}": its permissions start with "${namespace}"`,
			owner,
		);
	}
}

/**
 * Collects one owner's permissions. `registerPermission` rejects an id outside the owner's
 * namespace, which is what limits implications to permissions their declarer owns.
 */
export function permissionRegistrar(owner: Owner): {
	registerPermission(def: PermissionDef): void;
	readonly set: PermissionSet;
} {
	if (owner !== "core" && !PLUGIN_ID.test(owner)) {
		throw new PermissionRegistryError(`Invalid owner "${owner}"`, owner);
	}
	const permissions: PermissionDef[] = [];
	return {
		registerPermission(def) {
			assertOwned(owner, def.id);
			permissions.push(def);
		},
		set: { owner, permissions },
	};
}

/**
 * Builds the registry from core's and the enabled plugins' declarations. Throws a
 * `PermissionRegistryError` naming the fault for a duplicate or foreign id, a `type ⇒ global`
 * implication or a cycle. An unknown source never fails: it is skipped silently when its owner is
 * absent or disabled, and with a warning (returned and passed to `warn`) otherwise.
 */
export function buildRegistry(
	sets: readonly PermissionSet[],
	warn: (warning: RegistryWarning) => void = () => {},
): PermissionRegistry {
	const owners = new Set(sets.map((set) => set.owner));
	const defs = new Map<PermissionId, { def: PermissionDef; owner: Owner }>();
	for (const { owner, permissions } of sets) {
		for (const def of permissions) {
			assertOwned(owner, def.id);
			const rule = def.rule ?? { admin: true };
			const needs = "level" in rule ? "type" : "global";
			const kind = Object.keys(rule)[0]!;
			if (
				(kind === "level" || kind === "anyType" || kind === "anyone") &&
				def.scope !== needs
			) {
				throw new PermissionRegistryError(
					`Permission "${def.id}": a ${kind} rule needs ${needs} scope`,
					owner,
				);
			}
			if (defs.has(def.id)) {
				throw new PermissionRegistryError(
					`Permission "${def.id}" is registered twice`,
					owner,
				);
			}
			defs.set(def.id, { def, owner });
		}
	}

	const warnings: RegistryWarning[] = [];
	const direct = new Map<PermissionId, PermissionId[]>();
	for (const [target, { def, owner }] of defs) {
		const known: PermissionId[] = [];
		for (const source of new Set(def.impliedBy ?? [])) {
			const found = defs.get(source);
			if (!found) {
				if (owners.has(ownerOf(source))) {
					const warning = { owner, target, source };
					warnings.push(warning);
					warn(warning);
				}
				continue;
			}
			if (found.def.scope === "type" && def.scope === "global") {
				throw new PermissionRegistryError(
					`A type-scoped permission cannot imply a global one: ${source} ⇒ ${target} (declared by ${owner})`,
					owner,
				);
			}
			known.push(source);
		}
		direct.set(target, known);
	}

	assertAcyclic(direct, defs);

	const sources = new Map<PermissionId, Set<PermissionId>>();
	const closure = (id: PermissionId): Set<PermissionId> => {
		let result = sources.get(id);
		if (result) return result;
		result = new Set();
		for (const source of direct.get(id)!) {
			result.add(source);
			for (const further of closure(source)) result.add(further);
		}
		sources.set(id, result);
		return result;
	};
	const implies = new Map<PermissionId, Set<PermissionId>>(
		[...defs.keys()].map((id) => [id, new Set()]),
	);
	for (const id of defs.keys()) {
		for (const source of closure(id)) implies.get(source)!.add(id);
	}

	const registered = new Map<PermissionId, RegisteredPermission>();
	for (const [id, { def, owner }] of defs) {
		registered.set(id, {
			id,
			owner,
			scope: def.scope,
			rule: def.rule ?? { admin: true },
			label: def.label,
			uses: def.uses ?? [],
			impliedBy: direct.get(id)!,
			sources: closure(id),
			implies: implies.get(id)!,
		});
	}
	const list = [...registered.values()];
	return {
		get: (id) => registered.get(id as PermissionId),
		all: () => list,
		warnings,
	};
}

/** Throws for the first cycle found, naming it (`a ⇒ b ⇒ a`). */
function assertAcyclic(
	direct: ReadonlyMap<PermissionId, readonly PermissionId[]>,
	defs: ReadonlyMap<PermissionId, { owner: Owner }>,
): void {
	const done = new Set<PermissionId>();
	const path: PermissionId[] = [];
	const visit = (id: PermissionId): void => {
		if (done.has(id)) return;
		const at = path.indexOf(id);
		if (at !== -1) {
			// The path runs from targets to their sources; a cycle reads from source to target.
			const cycle = [...path.slice(at), id].reverse();
			throw new PermissionRegistryError(
				`Permission implications form a cycle: ${cycle.join(" ⇒ ")}`,
				defs.get(path.at(-1)!)!.owner,
			);
		}
		path.push(id);
		for (const source of direct.get(id)!) visit(source);
		path.pop();
		done.add(id);
	};
	for (const id of direct.keys()) visit(id);
}
