/*
 * The code of the virtual modules `virtual:plugins/*`, from the loaded plugins. Import
 * specifiers are absolute file paths; the host resolves them.
 */
import { pluginMessagePrefix } from "@tingbok/plugin-sdk/tooling";
import { type BinaryFile, binaryPathOf } from "./binaries.ts";
import { migrationFolderOf } from "./migrations.ts";
import { pluginSourceId } from "./sources.ts";
import type { LoadedPlugin } from "./validate.ts";

export const VIRTUAL_PLUGIN_MODULES = [
	"manifests",
	"summaries",
	"server",
	"client",
	"migrations",
	"binaries",
	"messages",
	"docs",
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
 * The contents of each `virtual:plugins/<name>` module. In a build, the migrations and the programs are the
 * copies in the build output (see `copyMigrations` and `copyBinaries`); otherwise the plugins' own folders and the
 * fetched programs in the cache.
 */
export function virtualPluginModules(
	loaded: readonly LoadedPlugin[],
	{
		inBuild = false,
		binaries = [],
	}: { inBuild?: boolean; binaries?: readonly BinaryFile[] } = {},
): Record<VirtualPluginModule, string> {
	const manifests = loaded.map((plugin) => ({ id: plugin.id, file: plugin.manifest }));
	return {
		binaries: `export const binaries = [\n${binaries
			.map(
				({ id, name, path }) =>
					`\t{ id: ${str(id)}, name: ${str(name)}, path: ${str(inBuild ? binaryPathOf(id, name) : path)} },\n`,
			)
			.join("")}];\n`,
		messages: messagesModule(loaded),
		docs: docsModule(loaded),
		manifests: `${imports(manifests.map((m) => m.file))}export const manifests = [\n${manifests
			.map(
				(m, index) =>
					`\t{ id: ${str(m.id)}, sourceId: ${pluginSourceId(index)}, manifest: p${index} },\n`,
			)
			.join("")}];\n`,
		summaries: summariesModule(loaded),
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
							`\t{ id: ${str(p.id)}, folder: ${str(inBuild ? migrationFolderOf(p.id) : p.migrationsDir)} },\n`,
						]
					: [],
			)
			.join("")}];\n`,
	};
}

/**
 * `virtual:plugins/summaries`: what the browser's runtime reads of each manifest, as plain data. The manifests
 * themselves hold schemas, parsers and lint rules, which only the editors need.
 */
function summariesModule(loaded: readonly LoadedPlugin[]): string {
	const namesOf = (surfaces: readonly { name: string }[] | undefined) =>
		surfaces?.map(({ name }) => ({ name }));
	const summaries = loaded.map(({ id, definition }) => ({
		id,
		version: definition.version,
		dependencies: definition.dependencies,
		slots: namesOf(definition.slots),
		components: namesOf(definition.components),
	}));
	return `export const summaries = ${JSON.stringify(summaries, null, "\t")};\n`;
}

/**
 * `virtual:plugins/messages`: each plugin's own message functions with the prefix of its keys, for the
 * server only (a dynamic lookup of a key, e.g. a settings title). The client never imports it, so the
 * messages stay out of the browser bundle.
 */
function messagesModule(loaded: readonly LoadedPlugin[]): string {
	const files = loaded.map((plugin) => `${plugin.dir}/i18n.gen.js`);
	return `${files
		.map((file, index) => `import { m as q${index} } from ${str(file)};\n`)
		.join("")}export const messages = {\n${loaded
		.map(
			(plugin, index) =>
				`\t${str(plugin.id)}: { prefix: ${str(pluginMessagePrefix(plugin.id))}, messages: q${index} },\n`,
		)
		.join("")}};\n`;
}

/**
 * `virtual:plugins/docs`: the Markdown files of each plugin's guide, for the server only. Vite reads them
 * (`?raw`), so a changed page is picked up in development.
 */
function docsModule(loaded: readonly LoadedPlugin[]): string {
	const files = loaded.flatMap((plugin) =>
		plugin.docs.map((file) => ({ plugin: plugin.id, ...file })),
	);
	return `${files
		.map(({ file }, index) => `import t${index} from ${str(`${file}?raw`)};\n`)
		.join("")}export const docs = [\n${files
		.map(
			({ plugin, locale, page }, index) =>
				`\t{ plugin: ${str(plugin)}, locale: ${str(locale)}, page: ${str(page)}, text: t${index} },\n`,
		)
		.join("")}];\n`;
}
