/*
 * The declaration a plugin needs to change protocols at system level (`protocolAccess` in its manifest). The app
 * and the test kit ask it before each such write. A write for a user needs none: the user's rights decide.
 */
import type { PluginId } from "../plugin/id.ts";
import type { ProtocolAccessRight } from "../plugin/protocol-writes.ts";

/** A plugin changed a protocol at system level without declaring it in its manifest. */
export class ProtocolAccessError extends Error {
	override name = "ProtocolAccessError";
	constructor(plugin: PluginId, right: ProtocolAccessRight) {
		super(
			`${plugin} changes protocols at system level, which needs protocolAccess: ["${right}"] in its manifest`,
		);
	}
}

/** Refuses a system-level write that the plugin's manifest does not declare. */
export function requireProtocolAccess(
	plugin: PluginId,
	declared: readonly ProtocolAccessRight[] | undefined,
	right: ProtocolAccessRight,
	actor: { readonly kind: string },
): void {
	if (actor.kind !== "system" || declared?.includes(right)) return;
	throw new ProtocolAccessError(plugin, right);
}
