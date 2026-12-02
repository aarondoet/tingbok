import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import {
	CORE_PATHS,
	formatDiagnostic,
	generateCore,
} from "../src/lib/i18n/compiler/fs.ts";

/**
 * Compiles the message catalogues into `src/lib/i18n/generated` when Vite starts (dev, build,
 * Vitest) and again whenever a catalogue changes; Vite's own watcher then hot-reloads the changed
 * modules. Resolves `virtual:i18n/m/<key>` (core message keys, as the SDK's components import
 * them) and `virtual:i18n/runtime`. An invalid catalogue fails the build; in development it is
 * reported and the previous output stays.
 */
export function i18n(): Plugin {
	let root = process.cwd();
	let command: "serve" | "build" = "serve";

	const generate = (fail: boolean) => {
		const result = generateCore(root);
		const lines = result.diagnostics.map((d) => formatDiagnostic(d, root));
		const errors = result.diagnostics.some((d) => d.level === "error");
		if (errors && fail) {
			throw new Error(`Invalid message catalogues:\n${lines.join("\n")}`);
		}
		for (const line of lines) console.warn(`[i18n] ${line}`);
	};

	return {
		name: "tingbok:i18n",
		enforce: "pre",
		config(config, env) {
			root = resolve(config.root ?? process.cwd());
			command = env.command;
			generate(command === "build");
		},
		configureServer(server) {
			const messages = join(root, CORE_PATHS.messages);
			server.watcher.add(messages);
			server.watcher.on("all", (_event, path) => {
				if (path.startsWith(messages) && path.endsWith(".json"))
					generate(false);
			});
		},
		resolveId(id) {
			if (id === "virtual:i18n/runtime") {
				return join(root, "src/lib/i18n/runtime.ts");
			}
			if (id.startsWith("virtual:i18n/m/")) {
				return join(
					root,
					CORE_PATHS.out,
					`m/${id.slice("virtual:i18n/m/".length)}.js`,
				);
			}
			return undefined;
		},
	};
}
