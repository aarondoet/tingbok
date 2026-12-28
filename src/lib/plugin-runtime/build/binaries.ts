/*
 * The programs of the plugins (`tingbokPlugin.binaries`), copied into the build output after `vite build`, as their
 * migrations are (`migrations.ts`): the image runs from another folder than the one that was built. Development and
 * the build fetch them into a cache first, so a program that cannot be fetched stops the build at its start.
 */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	fetchBinaries,
	type FetchBinariesOptions,
} from "@tingbok/plugin-sdk/tooling";
import type { PluginFolder } from "./sources.ts";

/** Where the build puts the programs of its plugins, relative to the application's root. */
export const PLUGIN_BINARIES_DIR = "build/plugin-binaries";

/** The folder that keeps fetched programs, relative to the root of the sources. */
const CACHE_DIR = "node_modules/.cache/plugin-binaries";

/** A program of a plugin, with its path. */
export type BinaryFile = { id: string; name: string; path: string };

/** A program in the build output: `<dir>/<namespace>/<name of the plugin>/<name>`. */
export function binaryPathOf(id: string, name: string): string {
	return join(PLUGIN_BINARIES_DIR, ...id.split(":"), name);
}

/** Fetches the programs of these plugins into the cache and returns where they are. */
export async function fetchPluginBinaries(
	folders: readonly Pick<PluginFolder, "id" | "binaries">[],
	root: string,
	options: Omit<FetchBinariesOptions, "cacheDir"> = {},
): Promise<BinaryFile[]> {
	const files: BinaryFile[] = [];
	for (const folder of folders) {
		const paths = await fetchBinaries(folder, {
			...options,
			cacheDir: join(root, CACHE_DIR),
		});
		for (const [name, path] of Object.entries(paths)) {
			files.push({ id: folder.id, name, path });
		}
	}
	return files;
}

/** Replaces the programs of the earlier build with these. */
export function copyBinaries(files: readonly BinaryFile[], root: string): void {
	rmSync(join(root, PLUGIN_BINARIES_DIR), { recursive: true, force: true });
	for (const { id, name, path } of files) {
		const target = join(root, binaryPathOf(id, name));
		mkdirSync(dirname(target), { recursive: true });
		cpSync(path, target);
	}
}
