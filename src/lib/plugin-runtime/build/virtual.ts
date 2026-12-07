/*
 * The code of the virtual modules `virtual:plugins/*`, from the loaded plugins. Import
 * specifiers are absolute file paths; the host resolves them.
 */
import { migrationFolderOf } from "./migrations.ts";
import { pluginSourceId } from "./sources.ts";
import type { LoadedPlugin } from "./validate.ts";

export const VIRTUAL_PLUGIN_MODULES = [
	"manifests",
	"server",
	"client",
	"migrations",
] as const;
export type VirtualPluginModule = (typeof VIRTUAL_PLUGIN_MODULES)[number];

const str = (value: string) => JSON.stringify(value);

/** `import pN from …` for each file, in order. */
const imports = (files: readonly string[]) =>
	files.map((file, index) => `import p${index} from ${str(file)};\n`).join("");

/** `export const <name> = { "<id>": pN, … }` over the plugins that have an entry file. */
function entryMap(
	name: string,
	entries: readonly { id: string; file: string }[],
): string {
	return `${imports(entries.map((e) => e.file))}export const ${name} = {\n${entries
		.map((e, index) => `\t${str(e.id)}: p${index},\n`)
		.join("")}};\n`;
}

/**
 * The contents of each `virtual:plugins/<name>` module. In a build, the migrations are the copies in
 * the build output (see `copyMigrations`); otherwise the plugins' own folders.
 */
export function virtualPluginModules(
	loaded: readonly LoadedPlugin[],
	{ buildMigrations = false }: { buildMigrations?: boolean } = {},
): Record<VirtualPluginModule, string> {
	const manifests = loaded.map((plugin) => ({ id: plugin.id, file: plugin.manifest }));
	return {
		manifests: `${imports(manifests.map((m) => m.file))}export const manifests = [\n${manifests
			.map(
				(m, index) =>
					`\t{ id: ${str(m.id)}, sourceId: ${pluginSourceId(index)}, manifest: p${index} },\n`,
			)
			.join("")}];\n`,
		server: entryMap(
			"servers",
			loaded.flatMap((p) => (p.server ? [{ id: p.id, file: p.server }] : [])),
		),
		client: entryMap(
			"clients",
			loaded.flatMap((p) => (p.client ? [{ id: p.id, file: p.client }] : [])),
		),
		migrations: `export const migrations = [\n${loaded
			.flatMap((p) =>
				p.migrationsDir
					? [
							`\t{ id: ${str(p.id)}, folder: ${str(buildMigrations ? migrationFolderOf(p.id) : p.migrationsDir)} },\n`,
						]
					: [],
			)
			.join("")}];\n`,
	};
}
