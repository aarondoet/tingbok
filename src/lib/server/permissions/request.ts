/*
 * The policy for a request: the actor from `event.locals` and `requirePermission()` for remote
 * functions and routes.
 */
import { getRequestEvent } from "$app/server";
import { raise } from "../errors.ts";
import { loadPolicy } from "./index.ts";
import type { Policy } from "./policy.ts";
import type { Actor, PermissionId, Resource } from "./types.ts";

/** The request's actor: the signed-in user with their groups, or an anonymous visitor. */
export function actorOf(locals: App.Locals): Actor {
	const { user } = locals;
	return user
		? { kind: "user", id: user.id, groups: user.groups }
		: { kind: "anonymous" };
}

const policies = new WeakMap<App.Locals, Promise<Policy>>();

/** The request's policy, loaded once per request. */
export function requestPolicy(
	locals: App.Locals = getRequestEvent().locals,
): Promise<Policy> {
	let policy = policies.get(locals);
	if (!policy) {
		policy = loadPolicy();
		policies.set(locals, policy);
		policy.catch(() => policies.delete(locals));
	}
	return policy;
}

/**
 * Ensures the request's actor holds the permission (on the resource, for a type-scoped one), or
 * ends the request with a typed error: `unauthenticated` (401) for anonymous visitors (signing in
 * may help), `forbidden` (403) otherwise. Returns the actor and the policy for further checks.
 */
export async function requirePermission(
	permission: PermissionId,
	resource?: Resource,
	locals: App.Locals = getRequestEvent().locals,
): Promise<{ actor: Actor; policy: Policy }> {
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
	if (!policy.can(actor, permission, resource)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	return { actor, policy };
}
