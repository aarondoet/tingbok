/*
 * Copies the programs that the plugins of this build need (`tingbokPlugin.binaries`) into the build output, as
 * `plugin-migrations.ts` does with their migrations. `vite build` has fetched them into the cache before.
 * Usage: node scripts/plugin-binaries.ts
 */
import { plugins as configured } from "../plugins.config.ts";
import { localPluginFolders } from "../server/plugin-local.ts";
import {
	copyBinaries,
	fetchPluginBinaries,
} from "../src/lib/plugin-runtime/build/binaries.ts";
import {
	loadPluginFolders,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";

const root = process.cwd();
const local = await localPluginFolders(root);
const folders = loadPluginFolders(
	root,
	pluginEntries([...configured, ...local], process.env),
);
copyBinaries(await fetchPluginBinaries(folders, root), root);
