import { join, resolve } from "node:path";
import { type Plugin, runnerImport } from "vite";
import { plugins as configured } from "../plugins.config.ts";
import { CORE_PATHS } from "../src/lib/i18n/compiler/fs.ts";
import {
	loadPluginFolders,
	type PluginFolder,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";
import { loadManifests } from "../src/lib/plugin-runtime/build/load.ts";
import {
	VIRTUAL_PLUGIN_MODULES,
	virtualPluginModules,
} from "../src/lib/plugin-runtime/build/virtual.ts";
import type { LoadedPlugin } from "../src/lib/plugin-runtime/build/validate.ts";
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";

const PREFIX = "virtual:plugins/";
const RESOLVED = "\0virtual:plugins/";

/**
 * The plugin build: finds the plugins of `plugins.config.ts` (and the sample plugin in
 * test builds), writes each plugin's `i18n.gen.js`, evaluates the manifests through Vite's module
 * runner (so their message references resolve), validates them, and serves `virtual:plugins/*`.
 * In development the plugin folders are watched and a change reloads the modules.
 */
export function plugins(
	env: Record<string, string | undefined> = process.env,
): Plugin {
	let root = process.cwd();
	let folders: PluginFolder[] = [];
	let loaded: LoadedPlugin[] = [];
	// A build names the migrations' copies in its output; development and tests use the plugins' folders.
	let buildMigrations = false;

	/** Imports `virtual:i18n/m/<key>` from the generated core modules (the message compiler's output). */
	const messageResolver: Plugin = {
		name: "tingbok:plugins-messages",
		enforce: "pre",
		resolveId(id) {
			if (!id.startsWith("virtual:i18n/m/")) return undefined;
			return join(
				root,
				CORE_PATHS.out,
				`m/${id.slice("virtual:i18n/m/".length)}.js`,
			);
		},
	};

	const load = async () => {
		loaded = await loadManifests(folders, async (file) => {
			const result = await runnerImport<unknown>(file, {
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [messageResolver],
			});
			return result.module;
		});
	};

	return {
		name: "tingbok:plugins",
		enforce: "pre",
		config(config, { command }) {
			root = resolve(config.root ?? process.cwd());
			buildMigrations = command === "build";
			folders = loadPluginFolders(root, pluginEntries(configured, env));
			for (const folder of folders) writePluginI18n(folder.dir);
		},
		async buildStart() {
			await load();
		},
		resolveId(id) {
			return id.startsWith(PREFIX)
				? RESOLVED + id.slice(PREFIX.length)
				: undefined;
		},
		load(id) {
			if (!id.startsWith(RESOLVED)) return undefined;
			const name = id.slice(RESOLVED.length);
			const modules = virtualPluginModules(loaded, { buildMigrations });
			return (VIRTUAL_PLUGIN_MODULES as readonly string[]).includes(name)
				? modules[name as keyof typeof modules]
				: undefined;
		},
		configureServer(server) {
			const dirs = folders.map((folder) => folder.dir);
			server.watcher.add(dirs);
			let queue = Promise.resolve();
			server.watcher.on("all", (_event, path) => {
				if (!dirs.some((dir) => path.startsWith(dir + "/"))) return;
				if (path.includes("/node_modules/")) return;
				queue = queue.then(async () => {
					try {
						for (const folder of folders) writePluginI18n(folder.dir);
						await load();
					} catch (error) {
						server.config.logger.error(`[plugins] ${(error as Error).message}`);
						return;
					}
					for (const name of VIRTUAL_PLUGIN_MODULES) {
						const module = server.moduleGraph.getModuleById(RESOLVED + name);
						if (module) server.moduleGraph.invalidateModule(module);
					}
					server.ws.send({ type: "full-reload" });
				});
			});
		},
	};
}
