/*
 * Copies the migrations of the plugins in this build into the build output (after `vite build`, see
 * src/lib/plugin-runtime/build/migrations.ts). The server reads them from there, so the image and the
 * end-to-end artifact need no plugin source folders.
 * Usage: node scripts/plugin-migrations.ts
 */
import { plugins as configured } from "../plugins.config.ts";
import { copyMigrations } from "../src/lib/plugin-runtime/build/migrations.ts";
import {
	loadPluginFolders,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";

const root = process.cwd();
copyMigrations(
	loadPluginFolders(root, pluginEntries(configured, process.env)),
	root,
);
