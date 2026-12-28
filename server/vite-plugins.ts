import { resolve } from "node:path";
import {
	type EnvironmentModuleNode,
	type Plugin,
	runnerImport,
	type ViteDevServer,
} from "vite";
import { plugins as configured } from "../plugins.config.ts";
import {
	loadPluginFolders,
	type PluginFolder,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";
import {
	type BinaryFile,
	fetchPluginBinaries,
} from "../src/lib/plugin-runtime/build/binaries.ts";
import { loadManifests } from "../src/lib/plugin-runtime/build/load.ts";
import { sharedPackages } from "../src/lib/plugin-runtime/build/shared.ts";
import { classifyChange } from "../src/lib/plugin-runtime/build/development.ts";
import { messageResolver } from "../src/lib/plugin-runtime/build/message-resolver.ts";
import { writePluginEnv } from "../src/lib/plugin-runtime/build/env.ts";
import {
	VIRTUAL_PLUGIN_MODULES,
	virtualPluginModules,
} from "../src/lib/plugin-runtime/build/virtual.ts";
import type { LoadedPlugin } from "../src/lib/plugin-runtime/build/validate.ts";
import { localPluginFolders } from "./plugin-local.ts";
import sdk from "../packages/plugin-sdk/package.json" with { type: "json" };
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";

const PREFIX = "virtual:plugins/";
const RESOLVED = "\0virtual:plugins/";
/** The development hook the app installs (src/lib/plugin-runtime/dev.ts). */
const DEV_RELOAD_KEY = Symbol.for("tingbok.dev.reload");

/**
 * The changed module and every module between it and the server entry, when the server entry imports
 * the file (through its importers). Undefined when no server module imports it.
 */
function importersOf(
	server: ViteDevServer,
	file: string,
	serverFile: string,
): EnvironmentModuleNode[] | undefined {
	const graph = server.environments.ssr.moduleGraph;
	const seen = new Set<EnvironmentModuleNode>();
	const queue = [...(graph.getModulesByFile(file) ?? [])];
	let reached = false;
	while (queue.length > 0) {
		const node = queue.shift()!;
		if (seen.has(node)) continue;
		seen.add(node);
		if (node.file === serverFile) reached = true;
		queue.push(...node.importers);
	}
	return reached ? [...seen] : undefined;
}

/**
 * The plugin build: finds the plugins of `plugins.config.ts` (and the sample plugin in test builds), writes
 * each plugin's `i18n.gen.js`, evaluates the manifests through Vite's module runner (so their message
 * references resolve), validates them, and serves `virtual:plugins/*`.
 *
 * In development (`npm run dev`) the `path:` plugins of `plugins.local.ts` join, from folders outside the
 * host, and the plugin folders are watched:
 * - a manifest or a message: the virtual modules are rebuilt and the page reloads;
 * - a server entry, or a server module that imports the changed file: the plugin's setup runs again in the
 *   app (`dev.ts`), and a failure is shown in the overlay;
 * - anything else (client code, components): Vite's hot update.
 *
 * `envRoot` is the folder the plugins' variables are written below; the app reads those below its own root. A test
 * that builds with other plugins gives a folder of its own.
 */
export function plugins(
	env: Record<string, string | undefined> = process.env,
	{ envRoot }: { envRoot?: string } = {},
): Plugin {
	let root = process.cwd();
	let folders: PluginFolder[] = [];
	let loaded: LoadedPlugin[] = [];
	let binaries: BinaryFile[] = [];
	// A build names the copies in its output of migrations and programs; development and tests use the originals.
	let inBuild = false;

	/** Imports `virtual:i18n/m/<key>` from the generated core modules (the message compiler's output). */
	const resolver = messageResolver(() => root);

	const load = async () => {
		loaded = await loadManifests(folders, async (file) => {
			const result = await runnerImport<unknown>(file, {
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [resolver],
			});
			return result.module;
		});
	};

	/** Shows an error in the development overlay and in the log; the page keeps its state. */
	const overlay = (server: ViteDevServer, error: Error) => {
		server.config.logger.error(`[plugins] ${error.message}`);
		server.ws.send({
			type: "error",
			err: { message: error.message, stack: error.stack ?? "" },
		});
	};

	let reloads = 0;
	/** Runs a plugin's server setup again in the app, when the app has started and a change reaches it. */
	const reloadServer = async (server: ViteDevServer, folder: PluginFolder) => {
		const hook = (
			globalThis as Record<
				symbol,
				| { reloadServer: (entry: unknown) => Promise<string | undefined> }
				| undefined
			>
		)[DEV_RELOAD_KEY];
		const serverFile = folder.server!;
		// The app has not started yet: its first start loads the changed modules anyway.
		if (!hook) return;
		const module = (await server.ssrLoadModule(
			`${serverFile}?reload=${++reloads}`,
		)) as {
			default: unknown;
		};
		// A file saved half-way can load without its export: say so, rather than fail inside the setup.
		if (typeof module.default !== "object" || module.default === null) {
			throw new Error(
				`${folder.id}: the server entry must default-export defineServer(...)`,
			);
		}
		const manifest = loaded.find(
			(plugin) => plugin.id === folder.id,
		)?.definition;
		if (!manifest) return;
		const failure = await hook.reloadServer({
			id: folder.id,
			version: manifest.version,
			manifest,
			entry: module.default,
		});
		if (failure !== undefined)
			overlay(server, new Error(`${folder.id}: ${failure}`));
	};

	return {
		name: "tingbok:plugins",
		enforce: "pre",
		async config(config, { command }) {
			root = resolve(config.root ?? process.cwd());
			inBuild = command === "build";
			const local = await localPluginFolders(root);
			folders = loadPluginFolders(
				root,
				pluginEntries([...configured, ...local], env),
			);
			for (const folder of folders) writePluginI18n(folder.dir);
			// Not later: SvelteKit reads the variables while Vite is being set up, and would take those of the last build.
			await load();
			writePluginEnv(envRoot ?? root, loaded);
			binaries = await fetchPluginBinaries(folders, root);
			return {
				// A plugin with its own `node_modules` must not bring a second copy of the SDK or the editors.
				resolve: { dedupe: sharedPackages(sdk) },
				// The development plugins live outside the host, so Vite must be allowed to serve them.
				...(local.length > 0 && { server: { fs: { allow: local } } }),
			};
		},
		resolveId(id) {
			return id.startsWith(PREFIX)
				? RESOLVED + id.slice(PREFIX.length)
				: undefined;
		},
		load(id) {
			if (!id.startsWith(RESOLVED)) return undefined;
			const name = id.slice(RESOLVED.length);
			const modules = virtualPluginModules(loaded, { inBuild, binaries });
			return (VIRTUAL_PLUGIN_MODULES as readonly string[]).includes(name)
				? modules[name as keyof typeof modules]
				: undefined;
		},
		configureServer(server) {
			const dirs = folders.map((folder) => folder.dir);
			server.watcher.add(dirs);
			let queue = Promise.resolve();
			server.watcher.on("all", (_event, path) => {
				const folder = folders.find((candidate) =>
					path.startsWith(candidate.dir + "/"),
				);
				if (!folder) return;
				if (path.includes("/node_modules/")) return;
				queue = queue.then(async () => {
					try {
						const kind = classifyChange(path, folder);
						if (kind === "regenerate") {
							for (const other of folders) writePluginI18n(other.dir);
							await load();
							writePluginEnv(envRoot ?? root, loaded);
							for (const name of VIRTUAL_PLUGIN_MODULES) {
								const module = server.moduleGraph.getModuleById(
									RESOLVED + name,
								);
								if (module) server.moduleGraph.invalidateModule(module);
							}
							server.ws.send({ type: "full-reload" });
							return;
						}
						const serverFile = folder.server;
						if (serverFile === undefined) return;
						if (kind === "server") {
							invalidate(server, serverFile);
						} else {
							// A server module imports the changed file: every module between them is re-read.
							const chain = importersOf(server, path, serverFile);
							if (chain === undefined) return;
							for (const node of chain) {
								server.environments.ssr.moduleGraph.invalidateModule(node);
							}
						}
						await reloadServer(server, folder);
					} catch (error) {
						overlay(server, error as Error);
					}
				});
			});
		},
	};
}

/** Drops a module of the server's graph, so the next load reads it from disk. */
function invalidate(server: ViteDevServer, file: string): void {
	const graph = server.environments.ssr.moduleGraph;
	for (const node of graph.getModulesByFile(file) ?? []) {
		graph.invalidateModule(node);
	}
}
