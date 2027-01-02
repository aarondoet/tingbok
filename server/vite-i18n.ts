import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import MagicString from "magic-string";
import type { Plugin } from "vite";
import { plugins as configured } from "../plugins.config.ts";
import type { CompileResult } from "../src/lib/i18n/compiler/compile.ts";
import {
	CORE_MESSAGE_DIRS,
	CORE_PATHS,
	formatDiagnostic,
	generateCore,
	type SourceDirs,
} from "../src/lib/i18n/compiler/fs.ts";
import {
	loadPluginFolders,
	messageSources,
	pluginEntries,
} from "../src/lib/plugin-runtime/build/sources.ts";
import { pluginMessagePrefix } from "../packages/plugin-sdk/src/tooling/i18n.ts";
import { localPluginFolders } from "./plugin-local.ts";
import {
	definitionRefs,
	loaderCall,
	messageImportEdits,
	messageKeyOf,
	metadataModule,
	SIDECAR_MANIFEST,
	type SidecarManifest,
	sidecars,
} from "../src/lib/i18n/compiler/stage2.ts";

/**
 * Compiles the message catalogues into `src/lib/i18n/generated` when Vite starts (dev, build,
 * Vitest) and again whenever a catalogue changes; Vite's own watcher then hot-reloads the changed
 * modules. Resolves `virtual:i18n/m/<key>` (core message keys, as the SDK's components import
 * them) and `virtual:i18n/runtime`. An invalid catalogue fails the build; in development it is
 * reported and the previous output stays.
 *
 * Client builds load messages per locale (stage 2): code imports each message it uses directly
 * (so a message lands in the chunk that uses it), message modules keep only where their
 * definitions live, and every chunk with messages gets one file per locale with their bodies,
 * which a call appended to the chunk loads for the page's locale. The server learns which files
 * belong to which chunk from a manifest written into its output, to preload them. Development
 * and the server build keep every definition in the module (stage 1).
 */
export function i18n(
	env: Record<string, string | undefined> = process.env,
): Plugin[] {
	let root = process.cwd();
	let command: "serve" | "build" = "serve";
	let result: CompileResult | undefined;
	const manifest: SidecarManifest = {};
	/** Plugin sources and test-only fixtures, after core (set when Vite's config is read). */
	let extraSources: SourceDirs[] = [];
	/** The prefix of each plugin's keys, by the path of its `i18n.gen.js`. */
	let pluginPrefixes = new Map<string, string>();
	/** Catalogue folders whose changes recompile the messages. */
	let catalogueDirs: string[] = [];

	const generate = (fail: boolean) => {
		const generated = generateCore(root, { extraSources });
		const lines = generated.diagnostics.map((d) => formatDiagnostic(d, root));
		if (generated.diagnostics.some((d) => d.level === "error")) {
			if (fail) {
				throw new Error(`Invalid message catalogues:\n${lines.join("\n")}`);
			}
		} else {
			result = generated;
		}
		for (const line of lines) console.warn(`[i18n] ${line}`);
	};
	const generatedDir = () => join(root, CORE_PATHS.out);
	const runtime = () => join(root, "src/lib/i18n/runtime.ts");
	/** Whether a hook runs in the client build (stage 2 applies only there). */
	const clientBuild = (environment: { config: { consumer: string } }) =>
		command === "build" && environment.config.consumer === "client";

	const main: Plugin = {
		name: "tingbok:i18n",
		enforce: "pre",
		async config(config, viteEnv) {
			root = resolve(config.root ?? process.cwd());
			command = viteEnv.command;
			const local = await localPluginFolders(root);
			const folders = loadPluginFolders(
				root,
				pluginEntries([...configured, ...local], env),
			);
			pluginPrefixes = new Map(
				folders.map(({ dir, id }) => [
					join(dir, "i18n.gen.js"),
					pluginMessagePrefix(id),
				]),
			);
			extraSources = messageSources(folders, env);
			catalogueDirs = [
				...CORE_MESSAGE_DIRS.map((dir) => join(root, dir)),
				...extraSources.flatMap((source) =>
					[source.messages, source.translations].flatMap((dir) =>
						dir ? [resolve(root, dir)] : [],
					),
				),
			];
			generate(command === "build");
		},
		configureServer(server) {
			server.watcher.add(catalogueDirs);
			server.watcher.on("all", (_event, path) => {
				if (
					path.endsWith(".json") &&
					catalogueDirs.some((dir) => path.startsWith(dir + "/"))
				)
					generate(false);
			});
		},
		resolveId(id) {
			if (id === "virtual:i18n/runtime") return runtime();
			if (id.startsWith("virtual:i18n/m/")) {
				return join(
					generatedDir(),
					`m/${id.slice("virtual:i18n/m/".length)}.js`,
				);
			}
			return undefined;
		},
		load(id) {
			if (!clientBuild(this.environment)) return;
			const key = messageKeyOf(id, generatedDir());
			const definitions =
				key === undefined ? undefined : result?.bodies.get(key);
			return definitions && metadataModule(key!, definitions, runtime());
		},
		renderChunk(code, chunk) {
			if (!clientBuild(this.environment)) return;
			const keys = chunk.moduleIds.flatMap((id) => {
				const key = messageKeyOf(id, generatedDir());
				return key !== undefined && result?.bodies.has(key) ? [key] : [];
			});
			if (keys.length === 0) return;
			const dir = posix.join(
				posix.dirname(posix.dirname(chunk.fileName)),
				"i18n",
			);
			const files: Record<string, string> = {};
			const urls: Record<string, string> = {};
			for (const sidecar of sidecars(keys, result!.bodies, dir)) {
				this.emitFile({
					type: "asset",
					fileName: sidecar.fileName,
					source: sidecar.source,
				});
				files[sidecar.locale] = sidecar.fileName;
				urls[sidecar.locale] = posix.relative(
					posix.dirname(chunk.fileName),
					sidecar.fileName,
				);
			}
			const refs = definitionRefs(keys, result!.bodies);
			manifest[chunk.fileName] = { files, keys: refs };
			const output = new MagicString(code);
			output.append(loaderCall(urls, refs));
			return {
				code: output.toString(),
				map: output.generateMap({ hires: "boundary" }),
			};
		},
		generateBundle(_options, bundle) {
			if (!clientBuild(this.environment)) return;
			// renderChunk saw hash placeholders; the bundle has the final file names.
			for (const output of Object.values(bundle)) {
				if (output.type !== "chunk") continue;
				const entry = manifest[output.preliminaryFileName];
				if (!entry || output.preliminaryFileName === output.fileName) continue;
				manifest[output.fileName] = entry;
				delete manifest[output.preliminaryFileName];
			}
		},
		writeBundle() {
			if (!clientBuild(this.environment)) return;
			const target = join(root, ".svelte-kit/output/server", SIDECAR_MANIFEST);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, JSON.stringify(manifest));
		},
	};

	/** After Svelte compiled the components: import each used message directly. */
	const rewrite: Plugin = {
		name: "tingbok:i18n-imports",
		enforce: "post",
		transform(code, id) {
			if (!clientBuild(this.environment)) return;
			if (id.startsWith(generatedDir())) return;
			if (!/i18n\/generated\/messages\.js|i18n\.gen\.js/.test(code)) return;
			const edits = messageImportEdits(this.parse(code), (source) => {
				if (source.endsWith("i18n/generated/messages.js"))
					return (key) => `${generatedDir()}/m/${key}.js`;
				const prefix = pluginPrefixes.get(resolve(dirname(id), source));
				return prefix === undefined
					? undefined
					: (key) => `${generatedDir()}/m/${prefix}${key}.js`;
			});
			if (edits.length === 0) return;
			const output = new MagicString(code);
			for (const { start, end, text } of edits) {
				output.overwrite(start, end, text);
			}
			return {
				code: output.toString(),
				map: output.generateMap({ hires: "boundary" }),
			};
		},
	};

	return [main, rewrite];
}
