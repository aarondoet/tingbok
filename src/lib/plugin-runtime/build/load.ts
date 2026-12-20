/*
 * Evaluates each plugin's manifest through an injected importer (Vite's module runner at build
 * time, so that its message references resolve), then validates the set.
 */
import type { PluginManifest } from "@tingbok/plugin-sdk";
import { pluginDocFiles } from "./docs.ts";
import type { PluginFolder } from "./sources.ts";
import { type LoadedPlugin, validatePlugins } from "./validate.ts";

export class PluginBuildError extends Error {
	/** Every problem, one per line of the message. */
	readonly issues: readonly string[];

	constructor(issues: readonly string[]) {
		super(`Invalid plugins:\n${issues.join("\n")}`);
		this.name = "PluginBuildError";
		this.issues = issues;
	}
}

/** Imports each manifest and returns the loaded plugins; throws a `PluginBuildError` on problems. */
export async function loadManifests(
	folders: readonly PluginFolder[],
	importManifest: (file: string) => Promise<unknown>,
): Promise<LoadedPlugin[]> {
	const loaded: LoadedPlugin[] = [];
	const problems: string[] = [];
	for (const folder of folders) {
		const module = (await importManifest(folder.manifest)) as
			| { default?: unknown }
			| undefined;
		const manifest = module?.default;
		if (typeof manifest !== "object" || manifest === null) {
			problems.push(`${folder.id}: the manifest must default-export a plugin manifest`);
			continue;
		}
		const definition = manifest as PluginManifest;
		loaded.push({
			...folder,
			definition,
			docs: pluginDocFiles(folder.dir, definition.docs),
		});
	}
	const issues = validatePlugins(loaded);
	problems.push(...issues.map(({ plugin, message }) => `${plugin}: ${message}`));
	if (problems.length > 0) throw new PluginBuildError(problems);
	return loaded;
}
