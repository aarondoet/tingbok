/*
 * The permission check of plugins (`ctx.permissions.allows`), for whoever the plugin's code acts for. A plugin
 * passes group names as data and never reads a user's groups, so the group test stays here with the policy.
 */
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId, ProtocolRef, TypeRef } from "./types.ts";

/** The host's dependencies of the check. */
export type PluginPermissionDeps = {
	loadPolicy(): Promise<Policy>;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
	/** The protocol or the meeting type a question names; `undefined` when it does not exist. */
	protocolRef(protocolId: string): Promise<ProtocolRef | undefined>;
	meetingTypeRef(typeId: string): Promise<TypeRef | undefined>;
};

/** What a plugin asks (see `Permissions.allows` in the SDK). */
export type PluginPermissionQuestion = {
	permission: PermissionId;
	groups?: readonly string[];
	resource?: { protocolId: string } | { typeId: string };
};

/**
 * Whether the actor holds the permission. When `groups` is given (and not empty), the actor must also be in
 * one of them, unless it is the system or an admin. A resource that does not exist is answered like one that the
 * actor may not use.
 */
export async function allowsPluginActor(
	deps: PluginPermissionDeps,
	{ permission, groups = [], resource }: PluginPermissionQuestion,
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
	if (resource === undefined || actor.kind === "system") {
		return policy.can(actor, permission);
	}
	const ref = await ("protocolId" in resource
		? deps.protocolRef(resource.protocolId)
		: deps.meetingTypeRef(resource.typeId));
	return ref !== undefined && policy.can(actor, permission, ref);
}
