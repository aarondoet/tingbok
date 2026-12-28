/* The programs of a plugin (`ctx.binaries`): where the build put them, as absolute paths. */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { binaries as built } from "virtual:plugins/binaries";
import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";

/** `files` are this build's programs; a path is relative to the application's root unless it is absolute. */
export function pluginBinaries(
	id: PluginId,
	files: typeof built = built,
): ServerContext["binaries"] {
	return {
		path(name) {
			const file = files.find(
				(entry) => entry.id === id && entry.name === name,
			);
			const path = file && resolve(file.path);
			if (path === undefined || !existsSync(path)) {
				throw new Error(
					`The program ${name} of ${id} is not part of this build. Build the image again with tingbok-build.`,
				);
			}
			return path;
		},
	};
}
