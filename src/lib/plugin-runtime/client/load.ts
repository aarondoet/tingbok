/*
 * The client runtime of the enabled plugins, built from the plugins bundled into this build. The
 * server reports the enabled ids (root layout data); the bundled manifests give their versions and
 * the bundled client entries their registrations.
 */
import { clients } from "virtual:plugins/client";
import { manifests } from "virtual:plugins/manifests";
import type { PluginId } from "@tingbok/plugin-sdk";
import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";
import { LiveClient } from "#lib/live/client.ts";
import type { Availability } from "./availability.svelte.ts";
import {
	ClientRuntime,
	type LoadedClientPlugin,
	type RuntimeReports,
} from "./runtime.ts";

/**
 * The development warnings about a plugin's use of others (the server warns of undeclared reads the same way).
 * A production build neither calls them nor keeps the texts: the runtime gets no reports there.
 */
const warnings: RuntimeReports = {
	undeclaredRead: (consumer, plugin) =>
		console.warn(
			`${consumer} reads ${plugin}, which it does not declare as a dependency`,
		),
	undeclaredName: (owner, kind, name) =>
		console.warn(
			`The ${kind} ${name} is used, but the manifest of ${owner} does not declare it`,
		),
};

/** The connection of this page. It opens when a component listens, which only happens in the browser. */
const live = new LiveClient();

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
		import.meta.env.DEV ? warnings : undefined,
		live,
	);
}

/** The segments a plugin page path is matched with: `[namespace, name, ...path]`. */
export const pageSegments = (
	namespace: string,
	name: string,
	path: string | undefined,
): string[] => [namespace, name, ...(path ?? "").split("/").filter(Boolean)];
