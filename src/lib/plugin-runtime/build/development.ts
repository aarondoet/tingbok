/*
 * The plugins of the host's git-ignored `plugins.local.ts` (development and the build), and what a
 * changed file of a plugin folder means for the running server. Pure: the Vite plugin reads the file and
 * acts on the answer.
 */
import { resolve, sep } from "node:path";
import {
	type LocalEntry,
	specFromLocalEntry,
} from "../sources.ts";
import type { PluginFolder } from "./sources.ts";

/**
 * The folders of the `plugins.local.ts` entries, relative paths resolved against the host root. Only
 * `path:` entries load: a git reference or an npm package is fetched and pinned by the image builder
 * (`tingbok-build`), which writes `path:` entries for what it fetched. Throws with the entry's specifier
 * for anything else.
 */
export function developmentFolders(
	root: string,
	entries: readonly LocalEntry[],
): string[] {
	return entries.map((entry) => {
		const spec = specFromLocalEntry(entry);
		if (spec.kind !== "path") {
			throw new Error(
				`plugins.local.ts: ${spec.text}: plugins.local.ts loads only path: entries (a git reference or an npm package is given to tingbok-build)`,
			);
		}
		return resolve(root, spec.folder);
	});
}

/**
 * What a changed file of a plugin folder means:
 * - `regenerate`: the manifest, the package file or a message: the virtual modules are rebuilt and the
 *   page reloads with the new texts;
 * - `server`: the folder's server entry: its setup runs again;
 * - `other`: anything else (client code, components, migrations, data). Vite's own hot update handles
 *   what the page imports; the Vite plugin checks whether a server module imports the file.
 */
export type ChangeKind = "regenerate" | "server" | "other";

export function classifyChange(file: string, folder: PluginFolder): ChangeKind {
	const under = (dir: string) => file.startsWith(dir + sep) || file === dir;
	if (
		file === folder.manifest ||
		file === resolve(folder.dir, "package.json") ||
		under(folder.messagesDir) ||
		under(folder.translationsDir)
	) {
		return "regenerate";
	}
	if (folder.server !== undefined && file === folder.server) return "server";
	return "other";
}
