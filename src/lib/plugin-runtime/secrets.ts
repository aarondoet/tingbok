/*
 * `ctx.secrets` for one plugin: values sealed with the instance's settings key (AES-256-GCM). The
 * associated data names the plugin and the scope the plugin gives, so a value sealed in one place does
 * not open in another.
 */
import type { Secrets } from "@tingbok/plugin-sdk";
import { openSecret, sealSecret } from "./settings-secrets.ts";

/** The place a sealed value belongs to: its plugin and scope. */
function placeOf(pluginId: string, scope: string): string {
	return `plugin-secret:${pluginId}:${scope}`;
}

/** The plugin's `ctx.secrets`, sealed with the instance key. */
export function pluginSecrets(pluginId: string, key: Uint8Array): Secrets {
	return {
		seal: (plaintext, scope) =>
			sealSecret(key, plaintext, placeOf(pluginId, scope)),
		open: (sealed, scope) => openSecret(key, sealed, placeOf(pluginId, scope)),
	};
}
