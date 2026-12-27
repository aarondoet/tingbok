/*
 * Who the plugin code of this instance acts for (ADR 0081): the policy's own actor, with the groups or the
 * scopes it was let in with. `callAction` and `handleRoute` set it to the caller; hooks, events, jobs and the
 * setup run at system level.
 */
import { createActing } from "@tingbok/plugin-sdk/runtime/server";
import type { CurrentGroups } from "../server/auth/groups.ts";
import type { Actor } from "../server/permissions/types.ts";

export const acting = createActing<Actor>({ kind: "system" });

/** The user with their current groups, or `undefined` when the account is gone or its access has ended. */
export async function userActor(
	groups: { current(userId: string): Promise<CurrentGroups> },
	userId: string,
): Promise<Actor | undefined> {
	const current = await groups.current(userId);
	return current.kind === "ended"
		? undefined
		: { kind: "user", id: userId, groups: current.groups };
}
