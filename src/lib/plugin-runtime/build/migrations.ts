/*
 * The Drizzle folders of the plugins, copied into the build output after `vite build`. The server
 * reads a plugin's migrations from disk at startup, so they must travel with the build: the image
 * and the end-to-end artifact run from another checkout, where the source folder is not where the
 * build saw it. The folders are named relative to the application's root, as `drizzle` is.
 */
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { PluginFolder } from "./sources.ts";

/** Where the build puts the migrations of its plugins, relative to the application's root. */
export const PLUGIN_MIGRATIONS_DIR = "build/plugin-migrations";

/** The migrations folder of a plugin in the build output: `<dir>/<namespace>/<name>`. */
export function migrationFolderOf(id: string): string {
	const [namespace, name] = id.split(":");
	return join(PLUGIN_MIGRATIONS_DIR, namespace!, name!);
}

/**
 * Replaces the copies of the earlier build with the migrations of these plugins (the plugins without
 * migrations have none).
 */
export function copyMigrations(
	folders: readonly PluginFolder[],
	root: string,
): void {
	rmSync(join(root, PLUGIN_MIGRATIONS_DIR), { recursive: true, force: true });
	for (const folder of folders) {
		if (!folder.migrationsDir) continue;
		cpSync(folder.migrationsDir, join(root, migrationFolderOf(folder.id)), {
			recursive: true,
		});
	}
}
