/*
 * Who the plugin code of this instance acts for (ADR 0081): the policy's own actor, with the groups or the
 * scopes it was let in with. `callAction` and `handleRoute` set it to the caller; hooks, events, jobs and the
 * setup run at system level.
 */
import { createActing } from "@tingbok/plugin-sdk/runtime/server";
import type { Actor } from "../server/permissions/types.ts";

export const acting = createActing<Actor>({ kind: "system" });
