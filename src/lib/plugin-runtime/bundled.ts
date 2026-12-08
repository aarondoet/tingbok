/*
 * The plugins bundled into this build, as the server sees them: their manifests (versions and
 * dependencies), their message source and their Drizzle migrations. The build generates
 * the modules; nothing here reads the file system. The lookups take their entries as arguments, so
 * they are testable without a build; the defaults are this build's.
 */
import { messages as pluginMessageModules } from "virtual:plugins/messages";
import { manifests } from "virtual:plugins/manifests";
import { migrations } from "virtual:plugins/migrations";
import { servers } from "virtual:plugins/server";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import type { Msg } from "#lib/i18n/runtime.ts";
import type { InstalledPlugin } from "@tingbok/plugin-sdk/runtime";
import type { SetupEntry } from "@tingbok/plugin-sdk/runtime";

export type BundledManifest = {
	id: string;
	sourceId: number;
	manifest: PluginManifest;
};

/** Every bundled plugin, in build order. */
export const bundled: readonly BundledManifest[] = manifests;

/** The ids of the bundled plugins, in build order. */
export function bundledIds(
	entries: readonly BundledManifest[] = bundled,
): PluginId[] {
	return entries.map((entry) => entry.id as PluginId);
}

/**
 * The ids of the built-in plugins among them, in build order. The `builtin` namespace is theirs alone:
 * the image builder and `tingbok-plugin new` refuse it for a third-party plugin.
 */
export function builtInIds(
	entries: readonly BundledManifest[] = bundled,
): PluginId[] {
	return bundledIds(entries).filter((id) => id.startsWith("builtin:"));
}

/**
 * The server entries of the bundled plugins that have one, for the setup to run. `modules` maps an id
 * to its entry; the defaults are this build's.
 */
export function serverEntries(
	entries: readonly BundledManifest[] = bundled,
	modules: Record<string, unknown> = servers,
): SetupEntry[] {
	return entries.flatMap((entry) => {
		const module = modules[entry.id];
		if (!module) return [];
		return [
			{
				id: entry.id as PluginId,
				version: entry.manifest.version,
				manifest: entry.manifest,
				entry: module as SetupEntry["entry"],
			},
		];
	});
}

/** The range a plugin declares for one of its dependencies (required, optional or recommended). */
export function declaredRangeOf(
	consumer: PluginId,
	id: PluginId,
	entries: readonly BundledManifest[] = bundled,
): string | undefined {
	const dependencies = entries.find((entry) => entry.id === consumer)?.manifest
		.dependencies;
	return (
		dependencies?.required?.[id] ??
		dependencies?.optional?.[id] ??
		dependencies?.recommended?.[id]
	);
}

/** The message source ids of the bundled plugins (the sources no plugin of this build owns are the rest). */
export function ownedSourceIds(
	entries: readonly BundledManifest[] = bundled,
): number[] {
	return entries.map((entry) => entry.sourceId);
}

/** The registry's view of the bundled plugins. */
export function installedOf(
	entries: readonly BundledManifest[] = bundled,
): InstalledPlugin[] {
	return entries.map(({ manifest }) => ({ manifest }));
}

/** The message source of a bundled plugin, or undefined when it is not bundled. */
export function sourceOf(
	id: PluginId,
	entries: readonly BundledManifest[] = bundled,
): number | undefined {
	return entries.find((entry) => entry.id === id)?.sourceId;
}

/** The bundled version of a plugin, or undefined when the build does not include it. */
export function bundledVersion(
	id: PluginId,
	entries: readonly BundledManifest[] = bundled,
): string | undefined {
	return bundledInfo(id, entries)?.version;
}

/**
 * The build facts of a bundled plugin the commands need: its version and its migrations folder, if
 * it has one. Undefined when the build does not include the plugin.
 */
export function bundledInfo(
	id: PluginId,
	entries: readonly BundledManifest[] = bundled,
	folders: readonly { id: string; folder: string }[] = migrations,
): { version: string; folder: string | undefined } | undefined {
	const entry = entries.find((candidate) => candidate.id === id);
	if (!entry) return undefined;
	return {
		version: entry.manifest.version,
		folder: folders.find((candidate) => candidate.id === id)?.folder,
	};
}

/**
 * The message of a plugin's own key (`plugin_<ns>_<name>_<short>`), looked up by its key: the prefix of
 * the plugin's keys names the plugin's messages. Undefined when the plugin does not own the key. Resolve
 * it with `textInSources` against the plugin's source. Server only; the browser never receives the messages.
 */
export function pluginMessageOf(
	id: PluginId,
	key: string,
	modules: typeof pluginMessageModules = pluginMessageModules,
): Msg | undefined {
	const owned = modules[id];
	if (!owned || !key.startsWith(owned.prefix)) return undefined;
	return owned.messages[key.slice(owned.prefix.length)];
}
