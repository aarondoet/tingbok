/*
 * Build-time checks of the plugin folders: each manifest is valid, its id matches the
 * package's, the message prefixes do not collide, and a required or optional dependency on a
 * built-in is satisfied by the bundled version.
 */
import { isPluginId, type PluginManifest, manifestIssues } from "@tingbok/plugin-sdk";
import { pluginMessagePrefix, satisfiesRange } from "@tingbok/plugin-sdk/tooling";
import type { PluginDocFile } from "./docs.ts";
import type { PluginFolder } from "./sources.ts";

/** A plugin folder whose manifest module has been evaluated; `definition` is its manifest, `docs` its guide. */
export type LoadedPlugin = PluginFolder & {
	definition: PluginManifest;
	docs: readonly PluginDocFile[];
};

export type PluginIssue = { plugin: string; message: string };

const BUILTIN = "builtin:";

/** Every problem of the loaded plugins; empty when the build may continue. */
export function validatePlugins(loaded: readonly LoadedPlugin[]): PluginIssue[] {
	const issues: PluginIssue[] = [];
	const add = (plugin: string, message: string) => issues.push({ plugin, message });
	const ids = new Map<string, number>();
	const prefixes = new Map<string, string>();

	for (const plugin of loaded) {
		const { id } = plugin;
		ids.set(id, (ids.get(id) ?? 0) + 1);
		const manifestId = plugin.definition.id;
		if (manifestId !== id) {
			add(id, `the manifest's id "${String(manifestId)}" does not match tingbokPlugin.id "${id}"`);
		}
		for (const issue of manifestIssues(plugin.definition)) {
			add(id, `${issue.path}: ${issue.message}`);
		}
		const prefix = pluginMessagePrefix(id);
		const other = prefixes.get(prefix);
		if (other !== undefined && other !== id) {
			add(id, `its message prefix ${prefix} is the same as that of ${other}`);
		}
		prefixes.set(prefix, id);
	}
	for (const [id, count] of ids) {
		if (count > 1) add(id, `${count} plugin folders declare this id`);
	}

	const variables = new Map<string, string>();
	for (const plugin of loaded) {
		const names = [
			...Object.keys(plugin.definition.env ?? {}),
			...Object.keys(plugin.definition.secrets ?? {}),
		];
		for (const name of names) {
			const other = variables.get(name);
			if (other !== undefined && other !== plugin.id) {
				add(plugin.id, `env.${name} is also declared by ${other}; each variable has one owner`);
			}
			variables.set(name, plugin.id);
		}
	}

	const bundled = new Map(loaded.map((p) => [p.id, p.definition.version]));
	for (const plugin of loaded) {
		const dependencies = plugin.definition.dependencies ?? {};
		for (const kind of ["required", "optional"] as const) {
			for (const [target, range] of Object.entries(dependencies[kind] ?? {})) {
				if (!isPluginId(target) || !target.startsWith(BUILTIN)) continue;
				const version = bundled.get(target);
				if (version === undefined) continue;
				if (!satisfiesRange(version, range)) {
					add(
						plugin.id,
						`requires ${target} ${range}, but the bundled version is ${version}`,
					);
				}
			}
		}
	}
	return issues;
}
