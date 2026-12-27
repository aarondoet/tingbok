/*
 * The permission check of plugins (`ctx.permissions.allows`), for whoever the plugin's code acts for. A plugin
 * passes group names as data and never reads a user's groups, so the group test stays here with the policy.
 */
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId } from "./types.ts";

/** The host's dependencies of the check. */
export type PluginPermissionDeps = {
	loadPolicy(): Promise<Policy>;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
};

/**
 * Whether the actor holds the permission. When `groups` is given (and not empty), the actor must also be in
 * one of them, unless it is the system or an admin.
 */
export async function allowsPluginActor(
	deps: PluginPermissionDeps,
	permission: PermissionId,
	groups: readonly string[] = [],
): Promise<boolean> {
	const actor = deps.actor();
	const policy = await deps.loadPolicy();
	if (
		groups.length > 0 &&
		actor.kind !== "system" &&
		!policy.isAdmin(actor) &&
		!groups.some((group) => policy.hasGroup(actor, group))
	) {
		return false;
	}
	return policy.can(actor, permission);
}
