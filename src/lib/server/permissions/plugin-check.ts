/*
 * The actor-aware permission check of plugins (`ctx.permissions.allows`). A plugin names the actor and
 * the permission; the host resolves the actor's current groups and asks the policy. Plugins pass group
 * names as data and never read a user's groups, so the group test stays here with the policy.
 */
import type { CurrentGroups } from "../auth/groups.ts";
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId } from "./types.ts";

/** The host's dependencies of the check. */
export type PluginPermissionDeps = {
	loadPolicy(): Promise<Policy>;
	groups: { current(userId: string): Promise<CurrentGroups> };
};

/** An actor as a plugin names it: its kind and, for a user, its id. */
export type PluginActorRef = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/**
 * Whether the actor holds the permission. A user is checked with their current groups; a user whose
 * account has ended, a token and a malformed actor are refused. When `groups` is given (and not empty),
 * the actor must also be in one of them, unless the actor is an admin.
 */
export async function allowsPluginActor(
	deps: PluginPermissionDeps,
	actor: PluginActorRef,
	permission: PermissionId,
	options: { groups?: readonly string[] } = {},
): Promise<boolean> {
	const who = await policyActor(deps, actor);
	if (who === undefined) return false;
	const policy = await deps.loadPolicy();
	const groups = options.groups ?? [];
	if (
		groups.length > 0 &&
		who.kind !== "system" &&
		!policy.isAdmin(who) &&
		!groups.some((group) => policy.hasGroup(who, group))
	) {
		return false;
	}
	return policy.can(who, permission);
}

async function policyActor(
	deps: PluginPermissionDeps,
	actor: PluginActorRef,
): Promise<Actor | undefined> {
	if (actor.kind === "anonymous") return { kind: "anonymous" };
	if (actor.kind === "system") return { kind: "system" };
	if (actor.kind !== "user" || actor.id === undefined) return undefined;
	const current = await deps.groups.current(actor.id);
	if (current.kind === "ended") return undefined;
	return { kind: "user", id: actor.id, groups: current.groups };
}
