/*
 * The vocabulary of the permission policy (SPEC §10.1): actors, resources, levels, rules,
 * permission definitions and the query-side filter.
 */
import type { I18nKey } from "#lib/i18n/runtime.ts";

/** The access levels on a meeting type, lowest first. Each includes the ones before it. */
export const LEVELS = ["public", "internal", "editorial", "manage"] as const;

export type Level = (typeof LEVELS)[number];

/** An actor's level on a type or protocol: a level, or no access at all. */
export type AccessLevel = "none" | Level;

/** A namespaced permission id: `<ns>:<resource>.<action>`, such as `core:protocol.read`. */
export type PermissionId = `${string}:${string}.${string}`;

/**
 * Who acts.
 * - `user`: a signed-in user with their current group snapshot.
 * - `token`: an API token, acting with its owner's live groups, limited to its scopes.
 * - `system`: jobs and the indexer; not subject to groups.
 * - `anonymous`: nobody is signed in.
 */
export type Actor =
	| { kind: "user"; id: string; groups: ReadonlySet<string> }
	| {
			kind: "token";
			id: string;
			ownerId: string;
			ownerGroups: ReadonlySet<string>;
			scopes: ReadonlySet<PermissionId>;
	  }
	| { kind: "system" }
	| { kind: "anonymous" };

/** A meeting type. */
export type TypeRef = { kind: "type"; id: string };

/** A protocol: its meeting type and whether it is published. */
export type ProtocolRef = {
	kind: "protocol";
	id: string;
	typeId: string;
	published: boolean;
};

export type Resource = TypeRef | ProtocolRef;

/**
 * Who holds a permission:
 * - `{ admin: true }`: admins only (the default);
 * - `{ authenticated: true }`: every signed-in user (and token);
 * - `{ anyone: true }` (global scope): everyone, anonymous visitors included (tokens still need it
 *   in their scopes);
 * - `{ level: L }` (type scope): the actor's level on the resource is at least `L`;
 * - `{ anyType: L }` (global scope): the actor holds at least `L` on some type.
 */
export type Rule =
	| { admin: true }
	| { authenticated: true }
	| { anyone: true }
	| { level: Level }
	| { anyType: Level };

export type PermissionScope = "global" | "type";

/** A permission as core (`registerPermission`) or a plugin manifest (`PermissionDef`) declares it. */
export interface PermissionDef {
	id: PermissionId;
	scope: PermissionScope;
	/** Defaults to `{ admin: true }`. */
	rule?: Rule;
	/** Shown in the permissions overview. */
	label: I18nKey;
	/** Permissions whose holders also hold this one (declared on the target). */
	impliedBy?: readonly PermissionId[];
	/**
	 * Where the permission is checked: the repository paths of the routes and remote functions that
	 * check it. The permissions overview shows them; a unit test keeps them complete for core.
	 */
	uses?: readonly string[];
}

/**
 * Which meeting types a permission covers, for list queries (`filter`): every type, the listed
 * types, only the published protocols of the listed types (anonymous readers), or nothing.
 */
export type TypeFilter =
	| { kind: "all" }
	| { kind: "types"; typeIds: readonly string[] }
	| { kind: "published"; typeIds: readonly string[] }
	| { kind: "none" };

/** A meeting type's access data, as the policy needs it. */
export interface TypeAccess {
	anonymousRead: boolean;
	/** The groups on each list, verbatim. */
	lists: Readonly<Record<Level, ReadonlySet<string>>>;
}

/** Every meeting type's access data, by type id. */
export type TypeAccessSnapshot = ReadonlyMap<string, TypeAccess>;

/** The deny-only `permission.check` hook: returns false to deny. Runs after the rule. */
export type PermissionCheck = (
	actor: Actor,
	permission: PermissionId,
	resource: Resource | undefined,
) => boolean;
