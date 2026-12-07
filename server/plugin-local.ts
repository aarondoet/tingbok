import { existsSync } from "node:fs";
import { join } from "node:path";
import { runnerImport } from "vite";
import { developmentFolders } from "../src/lib/plugin-runtime/build/development.ts";
import type { LocalEntry } from "../src/lib/plugin-runtime/sources.ts";

/**
 * The folders of the host's git-ignored `plugins.local.ts` (its default export lists the development
 * plugins), in development only (`npm run dev`). The build and the tests never load them. Read by the
 * message compiler and by the plugin build, so both see the same plugins.
 */
export async function localPluginFolders(
	root: string,
	command: "serve" | "build",
): Promise<string[]> {
	if (command !== "serve") return [];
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
