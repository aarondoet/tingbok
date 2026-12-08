import { existsSync } from "node:fs";
import { join } from "node:path";
import { runnerImport } from "vite";
import { developmentFolders } from "../src/lib/plugin-runtime/build/development.ts";
import type { LocalEntry } from "../src/lib/plugin-runtime/sources.ts";

/**
 * The folders of the host's git-ignored `plugins.local.ts` (its default export lists the plugins
 * loaded from folders). Read in development and by the build, so that `npm run dev`, the message
 * compiler and the plugin build all see the same plugins. The image builder writes it into its
 * scratch copy, with the folders it fetched. The test runs have none, so they never load it.
 */
export async function localPluginFolders(root: string): Promise<string[]> {
	const file = join(root, "plugins.local.ts");
	if (!existsSync(file)) return [];
	const result = await runnerImport<{ default?: unknown }>(file, {
		root,
		configFile: false,
		logLevel: "silent",
	});
	if (!Array.isArray(result.module.default)) {
		throw new Error(
			"plugins.local.ts must default-export a list of plugin entries",
		);
	}
	return developmentFolders(root, result.module.default as LocalEntry[]);
}
