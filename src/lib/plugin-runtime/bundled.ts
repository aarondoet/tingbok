/*
 * The plugins bundled into this build, as the server sees them: their manifests (versions and
 * dependencies), their message source and their Drizzle migrations (SPEC §8.2). The build generates
 * the modules; nothing here reads the file system. The lookups take their entries as arguments, so
 * they are testable without a build; the defaults are this build's.
 */
import { manifests } from "virtual:plugins/manifests";
import { migrations } from "virtual:plugins/migrations";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import type { InstalledPlugin } from "./registry.ts";

export type BundledManifest = {
	id: string;
	sourceId: number;
	manifest: PluginManifest;
};

/** Every bundled plugin, in build order. */
export const bundled: readonly BundledManifest[] = manifests;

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
