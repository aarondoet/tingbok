import { mkdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { Plugin } from "vite";
import { pluginMessagePrefix } from "../../packages/plugin-sdk/src/tooling/index.ts";
import { writePluginI18n } from "../../packages/plugin-sdk/src/tooling/i18n.ts";
import { compile } from "../../src/lib/i18n/compiler/compile.ts";
import {
	formatDiagnostic,
	readSource,
	writeGenerated,
} from "../../src/lib/i18n/compiler/fs.ts";
import { loadPluginFolders } from "../../src/lib/plugin-runtime/build/sources.ts";

const MESSAGE = "virtual:i18n/m/";

/**
 * The compiled messages of plugins that are not in the default build, for their tests. The app's catalogue
 * does not have them, so each plugin's are compiled into a folder of their own (`.vitest/official/`, git-ignored)
 * and imports of its keys resolve there. They count as source 0, so a test sets `sources: [0]`.
 */
export function officialMessages(
	root: string,
	entries: readonly string[],
): Plugin {
	const catalogues = loadPluginFolders(root, entries).map((folder) => {
		const prefix = pluginMessagePrefix(folder.id);
		const out = join(root, ".vitest/official", basename(folder.dir));
		mkdirSync(out, { recursive: true });
		const lib = relative(join(out, "m"), join(root, "src/lib/i18n"));
		const result = compile(
			[readSource(root, { id: 0, prefix, messages: folder.messagesDir })],
			{
				runtimeImport: `${lib}/runtime.ts`,
				localesImport: `${lib}/locales.ts`,
			},
		);
		if (result.diagnostics.length > 0) {
			throw new Error(
				result.diagnostics.map((d) => formatDiagnostic(d, root)).join("\n"),
			);
		}
		writeGenerated(out, result.files);
		writePluginI18n(folder.dir);
		return { prefix, out };
	});
	return {
		name: "tingbok:official-messages",
		enforce: "pre",
		resolveId(id) {
			if (!id.startsWith(MESSAGE)) return undefined;
			const key = id.slice(MESSAGE.length);
			const own = catalogues.find(({ prefix }) => key.startsWith(prefix));
			return own && join(own.out, "m", `${key}.js`);
		},
	};
}
