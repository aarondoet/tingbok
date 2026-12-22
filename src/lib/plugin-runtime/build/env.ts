/*
 * The environment variables the plugins declare (`manifest.env`): collected at build time into the generated
 * module `src/lib/plugin-runtime/generated/plugin-env.ts`, which `src/env.ts` merges with the core variables, so
 * that the startup checks cover them. Plain data only: the module imports nothing, so the server and command-line
 * bundles can read it without the Vite plugins.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PluginEnvKind } from "@tingbok/plugin-sdk";
import type { LoadedPlugin } from "./validate.ts";

/** One declared variable, with the plugin that declares it. */
export type PluginEnvDeclaration = {
	plugin: string;
	name: string;
	kind: PluginEnvKind;
	secret: boolean;
};

/** The file the declarations are written to, relative to the repository root. */
export const PLUGIN_ENV_MODULE = "src/lib/plugin-runtime/generated/plugin-env.ts";

/** Every declared variable, in plugin order. Names are checked by the manifest validator. */
export function pluginEnvDeclarations(
	loaded: readonly LoadedPlugin[],
): PluginEnvDeclaration[] {
	return loaded.flatMap((plugin) =>
		Object.entries(plugin.definition.env ?? {}).map(([name, variable]) => ({
			plugin: plugin.id,
			name,
			kind: variable.kind,
			secret: variable.secret === true,
		})),
	);
}

/** The text of the generated module for these declarations. */
export function pluginEnvSource(
	declarations: readonly PluginEnvDeclaration[],
): string {
	const lines = declarations.map(
		(declaration) =>
			`\t{ plugin: ${JSON.stringify(declaration.plugin)}, name: ${JSON.stringify(declaration.name)}, kind: ${JSON.stringify(declaration.kind)}, secret: ${declaration.secret} },\n`,
	);
	return `/*
 * Generated from the plugins' manifests (their \`env\`) by the plugin build. Do not edit: change the manifest instead.
 */
export const pluginEnv = [
${lines.join("")}] as const;
`;
}

/** Writes the generated module below `root`, creating its folder. */
export function writePluginEnv(
	root: string,
	loaded: readonly LoadedPlugin[],
): void {
	const file = join(root, PLUGIN_ENV_MODULE);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, pluginEnvSource(pluginEnvDeclarations(loaded)));
}
