/*
 * Writes the declarations of the plugins' actions (src/lib/plugin-runtime/generated/plugin-actions.ts) from
 * the configured plugins, so `pluginActions(id)` is typed. Run before the type check (`npm run check`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plugins } from "../plugins.config.ts";
import { actionTypesSource } from "../src/lib/plugin-runtime/build/actions-types.ts";
import {
	loadPluginFolders,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src/lib/plugin-runtime/generated/plugin-actions.ts");
const folders = loadPluginFolders(root, pluginEntries(plugins, process.env));
const entries = folders.flatMap((folder) =>
	folder.server ? [{ id: folder.id, server: folder.server }] : [],
);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, actionTypesSource(entries, out));
console.log(`plugin-actions: ${entries.length} server entries (${out})`);
