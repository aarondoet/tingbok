/*
 * The vocabulary of the permission policy (SPEC §10.1): actors, resources, levels, rules,
 * permission definitions and the query-side filter.
 */
import {
	LEVELS,
	type Level,
	type PermissionDef as PluginPermissionDef,
	type PermissionId,
	type PermissionScope,
	type Rule,
} from "../../../../packages/plugin-sdk/src/plugin/permissions.ts";

export { LEVELS };
export type { Level, PermissionId, PermissionScope, Rule };

/** An actor's level on a type or protocol: a level, or no access at all. */
export type AccessLevel = "none" | Level;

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

/** A permission as core (`registerPermission`) declares it: the manifest's, plus where it is checked. */
export interface PermissionDef extends PluginPermissionDef {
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
