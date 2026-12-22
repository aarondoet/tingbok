/*
 * Writes the environment variables the plugins declare (their manifests' `env`) to
 * src/lib/plugin-runtime/generated/plugin-env.ts, which src/env.ts merges with the core variables. The dev server and
 * the build write it too; the type check and the command-line entries run this first (`npm run plugin:env`).
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { plugins } from "../plugins.config.ts";
import { writePluginEnv } from "../src/lib/plugin-runtime/build/env.ts";
import { loadManifests } from "../src/lib/plugin-runtime/build/load.ts";
import { messageResolver } from "../src/lib/plugin-runtime/build/message-resolver.ts";
import {
	loadPluginFolders,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folders = loadPluginFolders(root, pluginEntries(plugins, process.env));
// Manifests import their messages through Vite's virtual modules, so they are evaluated by Vite's module runner,
// as the plugin build does (vite-plugins.ts).
for (const folder of folders) writePluginI18n(folder.dir);
const resolver = messageResolver(() => root);
const loaded = await loadManifests(folders, async (file) => {
	const result = await runnerImport<unknown>(file, {
		root,
		configFile: false,
		logLevel: "silent",
		plugins: [resolver],
	});
	return result.module;
});
writePluginEnv(root, loaded);
console.log(`plugin-env: ${loaded.length} plugins`);
