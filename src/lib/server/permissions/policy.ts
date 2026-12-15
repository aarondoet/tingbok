/*
 * The `Policy`: the only code that looks at groups. Every permission decision is
 * `can` (one resource) or `filter` (list queries), evaluated synchronously over the actor and the
 * data loaded for the request: the permission registry and the types' access lists.
 */
import type {
	PermissionRegistry,
	RegisteredPermission,
} from "@tingbok/plugin-sdk/runtime";
import {
	type AccessLevel,
	type Actor,
	LEVELS,
	type Level,
	type PermissionCheck,
	type PermissionId,
	type Resource,
	type TypeAccess,
	type TypeAccessSnapshot,
	type TypeFilter,
} from "./types.ts";

export interface Policy {
	/** Whether the actor is in the admin group (`OIDC_ADMIN_GROUP`). Admins pass every check. */
	isAdmin(actor: Actor): boolean;
	/** The actor's groups: a user's snapshot, a token owner's live groups, otherwise none. */
	groupsOf(actor: Actor): ReadonlySet<string>;
	hasGroup(actor: Actor, group: string): boolean;
	/** The actor's level on a type or protocol. */
	accessLevel(actor: Actor, target: Resource): AccessLevel;
	/** Whether the actor holds the permission (on the resource, for a type-scoped one). */
	can(actor: Actor, permission: PermissionId, resource?: Resource): boolean;
	/** The types on which the actor holds the permission, for list queries. */
	filter(actor: Actor, permission: PermissionId): TypeFilter;
}

/**
 * The type-scoped permission anonymous visitors may hold (on published protocols of open types).
 * Besides it they hold only global permissions whose own rule is `{ anyone: true }`.
 */
const ANONYMOUS_PERMISSION: PermissionId = "core:protocol.read";

/**
 * The permission that stands for each level, highest first: a token's level on a type is the
 * highest one whose permission it holds there, so its scopes cap the level.
 */
const LEVEL_PERMISSIONS: readonly [Level, PermissionId][] = [
	["manage", "core:meeting-type.manage"],
	["editorial", "core:protocol.edit"],
	["internal", "core:protocol.read-internal"],
	["public", "core:protocol.read"],
];

const NO_GROUPS: ReadonlySet<string> = new Set();

function rank(level: AccessLevel): number {
	return level === "none" ? -1 : LEVELS.indexOf(level);
}

function typeIdOf(resource: Resource): string {
	return resource.kind === "type" ? resource.id : resource.typeId;
}

/**
 * The level that a set of groups gives on a type: the highest list containing one of them. An
 * empty `public` list admits every signed-in actor at `public`.
 */
function groupLevel(
	groups: ReadonlySet<string>,
	type: TypeAccess,
): AccessLevel {
	for (const level of [...LEVELS].reverse()) {
		for (const group of type.lists[level]) {
			if (groups.has(group)) return level;
		}
	}
	return type.lists.public.size === 0 ? "public" : "none";
}

/** The union of two filters (the actor holds the permission through either). */
function union(a: TypeFilter, b: TypeFilter): TypeFilter {
	if (a.kind === "all" || b.kind === "none") return a;
	if (b.kind === "all" || a.kind === "none") return b;
	// Only anonymous actors get `published` filters, and those are never combined.
	return {
		kind: "types",
		typeIds: [...new Set([...a.typeIds, ...b.typeIds])].sort(),
	};
}

export function createPolicy(options: {
	registry: PermissionRegistry;
	types: TypeAccessSnapshot;
	adminGroup: string;
	/** The `permission.check` hook: may deny after the rule. */
	check?: PermissionCheck;
}): Policy {
	const { registry, types, adminGroup, check = () => true } = options;
	const scopeClosures = new WeakMap<
		ReadonlySet<PermissionId>,
		ReadonlySet<string>
	>();

	// A system API key has no groups, so it is never an admin and never has a level from groups.
	const groupsOf = (actor: Actor): ReadonlySet<string> =>
		actor.kind === "user" ? actor.groups : NO_GROUPS;
	const isAdmin = (actor: Actor): boolean =>
		actor.kind === "user" && groupsOf(actor).has(adminGroup);
	const signedIn = (actor: Actor): boolean => actor.kind === "user";

	/** A key's scopes closed under implications: a scope brings everything it implies. */
	const tokenScopes = (
		actor: Extract<Actor, { kind: "token" }>,
	): ReadonlySet<string> => {
		let closed = scopeClosures.get(actor.scopes);
		if (!closed) {
			const set = new Set<string>();
			for (const scope of actor.scopes) {
				const found = registry.get(scope);
				if (!found) continue;
				set.add(scope);
				for (const implied of found.implies) set.add(implied);
			}
			closed = set;
			scopeClosures.set(actor.scopes, closed);
		}
		return closed;
	};

	/** The level from the actor's groups, before any scope cap. */
	const baseLevel = (actor: Actor, target: Resource): AccessLevel => {
		const type = types.get(typeIdOf(target));
		if (!type) return "none";
		if (actor.kind === "system" || isAdmin(actor)) return "manage";
		if (actor.kind === "anonymous") {
			return target.kind === "protocol" &&
				target.published &&
				type.anonymousRead
				? "public"
				: "none";
		}
		return groupLevel(groupsOf(actor), type);
	};

	const holdsRule = (
		actor: Actor,
		permission: RegisteredPermission,
		resource: Resource | undefined,
	): boolean => {
		if (actor.kind === "system" || isAdmin(actor)) return true;
		const { rule } = permission;
		if ("authenticated" in rule) return signedIn(actor);
		if ("anyone" in rule) return true;
		if ("level" in rule)
			return rank(baseLevel(actor, resource!)) >= rank(rule.level);
		if ("anyType" in rule) {
			// Anonymous visitors have no groups, so no level on any type.
			const groups = groupsOf(actor);
			return [...types.values()].some(
				(type) => rank(groupLevel(groups, type)) >= rank(rule.anyType),
			);
		}
		return false;
	};

	/**
	 * The permission's own rule, or any of its direct sources (in full, with their hooks), then
	 * the hook on the permission itself. A global permission ignores the resource; a type-scoped
	 * one needs a known type. `filter` evaluates without the hook, which works per resource.
	 */
	const holds = (
		actor: Actor,
		id: PermissionId,
		resource: Resource | undefined,
		memo: Map<PermissionId, boolean>,
		hook: PermissionCheck = check,
	): boolean => {
		const known = memo.get(id);
		if (known !== undefined) return known;
		const permission = registry.get(id);
		let result = false;
		if (permission) {
			const scoped = permission.scope === "type" ? resource : undefined;
			const located =
				permission.scope === "global" ||
				(scoped !== undefined && types.has(typeIdOf(scoped)));
			result =
				located &&
				(holdsRule(actor, permission, scoped) ||
					// Anonymous visitors hold a permission only through its own rule.
					(actor.kind !== "anonymous" &&
						permission.impliedBy.some((source) =>
							holds(actor, source, resource, memo, hook),
						))) &&
				hook(actor, id, scoped);
		}
		memo.set(id, result);
		return result;
	};

	const allowsAnyone = (permission: RegisteredPermission): boolean =>
		"anyone" in permission.rule;
	/** Whether anonymous visitors may hold the permission at all. */
	const openToAnonymous = (id: PermissionId): boolean => {
		if (id === ANONYMOUS_PERMISSION) return true;
		const permission = registry.get(id);
		return permission !== undefined && allowsAnyone(permission);
	};

	/**
	 * A system key holds a permission when its scopes (closed under implications) contain it: on
	 * every meeting type for a type-scoped one, which still needs a known type. Its rules do not apply.
	 */
	const keyHolds = (
		actor: Extract<Actor, { kind: "token" }>,
		permission: PermissionId,
		resource: Resource | undefined,
	): boolean => {
		if (!tokenScopes(actor).has(permission)) return false;
		// The scope closure holds registered permissions only, so this lookup always finds one.
		const registered = registry.get(permission)!;
		if (registered.scope === "global")
			return check(actor, permission, undefined);
		if (!resource || !types.has(typeIdOf(resource))) return false;
		return check(actor, permission, resource);
	};

	const can = (
		actor: Actor,
		permission: PermissionId,
		resource?: Resource,
	): boolean => {
		if (actor.kind === "anonymous" && !openToAnonymous(permission)) {
			return false;
		}
		if (actor.kind === "token") return keyHolds(actor, permission, resource);
		return holds(actor, permission, resource, new Map());
	};

	const ruleFilter = (
		actor: Actor,
		permission: RegisteredPermission,
	): TypeFilter => {
		const { rule } = permission;
		if ("level" in rule) {
			const groups = groupsOf(actor);
			const typeIds = [...types]
				.filter(
					([, type]) => rank(groupLevel(groups, type)) >= rank(rule.level),
				)
				.map(([id]) => id)
				.sort();
			return { kind: "types", typeIds };
		}
		return holdsRule(actor, permission, undefined)
			? { kind: "all" }
			: { kind: "none" };
	};

	const filter = (actor: Actor, id: PermissionId): TypeFilter => {
		const permission = registry.get(id);
		if (!permission) return { kind: "none" };
		if (actor.kind === "anonymous") {
			if (allowsAnyone(permission)) return { kind: "all" };
			if (id !== ANONYMOUS_PERMISSION) return { kind: "none" };
			const typeIds = [...types.keys()]
				.filter((typeId) =>
					holds(
						actor,
						id,
						{ kind: "protocol", id: "", typeId, published: true },
						new Map(),
						() => true,
					),
				)
				.sort();
			return { kind: "published", typeIds };
		}
		if (actor.kind === "token") {
			return tokenScopes(actor).has(id) ? { kind: "all" } : { kind: "none" };
		}
		if (actor.kind === "system" || isAdmin(actor)) return { kind: "all" };
		let result: TypeFilter = ruleFilter(actor, permission);
		for (const source of permission.sources) {
			result = union(result, ruleFilter(actor, registry.get(source)!));
		}
		return result;
	};

	const accessLevel = (actor: Actor, target: Resource): AccessLevel => {
		if (actor.kind !== "token") return baseLevel(actor, target);
		for (const [level, permission] of LEVEL_PERMISSIONS) {
			if (can(actor, permission, target)) return level;
		}
		return "none";
	};

	return {
		isAdmin,
		groupsOf,
		hasGroup: (actor, group) => groupsOf(actor).has(group),
		accessLevel,
		can,
		filter,
	};
}
