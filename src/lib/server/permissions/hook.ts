import type { HookEngine } from "@tingbok/plugin-sdk/runtime";
import type { Actor, Resource } from "./types.ts";
import type { PermissionCheck } from "./types.ts";

/**
 * The deny-only `permission.check` hook as the policy's check. Without a hook engine it denies
 * nothing; the instance passes `permissionCheckFrom(engine.denies)` at startup.
 */
export const permissionCheck: PermissionCheck = () => true;

/** The actor's id, when it has one. */
function actorId(actor: Actor): string | undefined {
	return actor.kind === "system" || actor.kind === "anonymous"
		? undefined
		: actor.id;
}

/**
 * The `permission.check` hook as the policy's check: the rule has allowed the action,
 * and the hook may still deny it. Synchronous, as the policy is.
 */
export function permissionCheckFrom(
	denies: HookEngine<unknown>["denies"],
): PermissionCheck {
	return (actor, permission, resource: Resource | undefined) =>
		!denies("permission.check", {
			actorId: actorId(actor),
			permission,
			resourceId: resource?.id,
		});
}
