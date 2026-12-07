/*
 * The generated declarations of the plugins' actions (the typed client of `pluginActions`). Each plugin
 * with a server entry augments `PluginActions` with the `actions` its entry declares, so the client is
 * typed without importing server code at runtime.
 */
import { dirname, relative, sep } from "node:path";

export type ActionEntry = { id: string; server: string };

/** The source of the generated module, written to `outFile` (its relative import paths depend on it). */
export function actionTypesSource(
	entries: readonly ActionEntry[],
	outFile: string,
): string {
	const dir = dirname(outFile);
	const members = entries.map(({ id, server }) => {
		const path = relative(dir, server).split(sep).join("/");
		const specifier = path.startsWith(".") ? path : `./${path}`;
		return `\t\t${JSON.stringify(id)}: ActionsOfEntry<typeof import(${JSON.stringify(specifier)})["default"]>;\n`;
	});
	return [
		"// Generated from plugins.config.ts by scripts/plugin-actions.ts. Do not edit.",
		'import type { ActionsOfEntry } from "@tingbok/plugin-sdk";',
		"",
		'declare module "@tingbok/plugin-sdk" {',
		"\tinterface PluginActions {",
		...members,
		"\t}",
		"}",
		"",
		"export {};",
		"",
	].join("\n");
}
