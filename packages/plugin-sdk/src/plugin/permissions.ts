/*
 * The permission vocabulary a plugin declares in its manifest. The policy that evaluates it
 * lives in the host.
 */
import type { I18nKey } from "../i18n/types.ts";
import type { PluginId } from "./id.ts";

/** The access levels on a meeting type, lowest first. Each includes the ones before it. */
export const LEVELS = ["public", "internal", "editorial", "manage"] as const;

export type Level = (typeof LEVELS)[number];

/** A namespaced permission id: `<ns>:<resource>.<action>`, such as `core:protocol.read`. */
export type PermissionId = `${string}:${string}.${string}`;

/** A permission id in the namespace of plugin `P`: `builtin:todos.edit` for `builtin:todos`. */
export type OwnPermissionId<P extends PluginId = PluginId> = `${P}.${string}`;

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

/** A permission as core (`registerPermission`) or a plugin manifest declares it. */
export interface PermissionDef {
	/** In the declaring plugin's namespace; the manifest validation rejects any other. */
	id: PermissionId;
	scope: PermissionScope;
	/** Defaults to `{ admin: true }`. */
	rule?: Rule;
	/** Shown in the permissions overview. */
	label: I18nKey;
	/**
	 * Marks the permission deprecated in this release, before it is removed or changed (from 1.0 on). Recorded
	 * in the API snapshot outside `api`, so marking it needs no version bump.
	 */
	deprecated?: boolean;
	/**
	 * Permissions (core's, other plugins' or the plugin's own) whose holders also hold this one.
	 * Declared on the target, so only its owner can make it implied.
	 */
	impliedBy?: readonly PermissionId[];
}

/** Whether a rule fits a scope: `anyone` and `anyType` are global only, `level` is type only. */
export function ruleFitsScope(rule: Rule, scope: PermissionScope): boolean {
	if ("level" in rule) return scope === "type";
	if ("anyone" in rule || "anyType" in rule) return scope === "global";
	return true;
}
