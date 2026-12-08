/*
 * Copies the migrations of the plugins in this build into the build output (after `vite build`, see
 * src/lib/plugin-runtime/build/migrations.ts). The server reads them from there, so the image and the
 * end-to-end artifact need no plugin source folders. The plugins are those of `plugins.config.ts` and
 * of the host's `plugins.local.ts` (the image builder writes the latter into its scratch copy).
 * Usage: node scripts/plugin-migrations.ts
 */
import { plugins as configured } from "../plugins.config.ts";
import { localPluginFolders } from "../server/plugin-local.ts";
import { copyMigrations } from "../src/lib/plugin-runtime/build/migrations.ts";
import {
	loadPluginFolders,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";

const root = process.cwd();
const local = await localPluginFolders(root);
copyMigrations(
	loadPluginFolders(
		root,
		pluginEntries([...configured, ...local], process.env),
	),
	root,
);
