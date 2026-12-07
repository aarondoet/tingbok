/*
 * Resolves `virtual:i18n/m/<key>` to the compiled core messages, so plugin manifests and entries
 * evaluated through Vite's module runner (the build, and the plugin checks) get their message
 * references. `root` is read when the import is resolved, since the build learns it from its config.
 */
import { join } from "node:path";
import type { Plugin } from "vite";
import { CORE_PATHS } from "../../i18n/compiler/fs.ts";

const PREFIX = "virtual:i18n/m/";

/** The resolver plugin for a module runner; `root` is the repository root. */
export function messageResolver(root: () => string): Plugin {
	return {
		name: "tingbok:plugins-messages",
		enforce: "pre",
		resolveId(id) {
			if (!id.startsWith(PREFIX)) return undefined;
			return join(root(), CORE_PATHS.out, `m/${id.slice(PREFIX.length)}.js`);
		},
	};
}
