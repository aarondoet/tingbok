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

/**
 * The development warning for a read of a plugin the reader does not declare (the server warns the same way).
 * A production build neither calls it nor keeps the text: the runtime gets no reporter there.
 */
function warnUndeclared(consumer: PluginId, plugin: PluginId): void {
	console.warn(
		`${consumer} reads ${plugin}, which it does not declare as a dependency`,
	);
}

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
		import.meta.env.DEV ? warnUndeclared : undefined,
	);
}

/** The segments a plugin page path is matched with: `[namespace, name, ...path]`. */
export const pageSegments = (
	namespace: string,
	name: string,
	path: string | undefined,
): string[] => [namespace, name, ...(path ?? "").split("/").filter(Boolean)];
