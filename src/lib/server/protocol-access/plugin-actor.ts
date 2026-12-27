/*
 * Who the audit log names for what a plugin does to a protocol: the plugin itself at system level, else the user
 * or the key it acted for, with the plugin in the entry.
 */
import type { AuditActor } from "../audit/log.ts";
import type { Actor } from "../permissions/types.ts";

export function pluginAuditActor(pluginId: string, actor: Actor): AuditActor {
	switch (actor.kind) {
		case "system":
			return { kind: "plugin", id: pluginId };
		case "anonymous":
			return { kind: "anonymous" };
		default:
			return { kind: actor.kind, id: actor.id, plugin: pluginId };
	}
}
