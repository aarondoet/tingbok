/*
 * The client runtime of the enabled plugins, built from the plugins bundled into this build. The
 * server reports the enabled ids (root layout data); the bundled manifests give their versions and
 * the bundled client entries their registrations.
 */
import { clients } from "virtual:plugins/client";
import { manifests } from "virtual:plugins/manifests";
import type { PluginId } from "@tingbok/plugin-sdk";
import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
import type { Availability } from "./availability.svelte.ts";
import { ClientRuntime, type LoadedClientPlugin } from "./runtime.ts";

/** The runtime of the enabled plugins `active` (in dependency order); an id that is not bundled is skipped. */
export function runtimeFor(
	active: readonly string[],
	availability?: Availability,
): ClientRuntime {
	const plugins = active.flatMap((id): LoadedClientPlugin[] => {
		const bundled = manifests.find((entry) => entry.id === id);
		if (!bundled) return [];
		return [
			{
				id: bundled.id as PluginId,
				version: bundled.manifest.version,
				manifest: bundled.manifest,
				entry: clients[id],
			},
		];
	});
	return new ClientRuntime(
		plugins,
		(plugin, name, input) => callPluginAction({ plugin, name, input }),
		availability,
	);
}

/** The segments a plugin page path is matched with: `[namespace, name, ...path]`. */
export const pageSegments = (
	namespace: string,
	name: string,
	path: string | undefined,
): string[] => [namespace, name, ...(path ?? "").split("/").filter(Boolean)];
