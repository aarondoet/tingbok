/*
 * The syntax registry of this instance: core's contributions plus the contributions of the plugins
 * that run, dependencies first. It is rebuilt when the set of running plugins changes, so a plugin
 * enabled or disabled on any instance (through the bus) changes what the indexer and the parser see.
 */
import {
	createSyntaxRegistry,
	type Registration,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import { bundled } from "./bundled.ts";
import { activePluginIds } from "./instance.ts";

let cached: { key: string; registry: SyntaxRegistry } | undefined;

/** The registration of every running plugin that contributes syntax, in dependency order. */
export function registrationsOf(
	ids: readonly string[],
	entries: typeof bundled = bundled,
): Registration[] {
	return ids.flatMap((id) => {
		const contribution = entries.find((entry) => entry.id === id)?.manifest
			.syntax;
		return contribution === undefined ? [] : [{ pluginId: id, contribution }];
	});
}

/** The live registry: core alone when no plugin contributes syntax, otherwise core plus the running plugins. */
export function liveSyntaxRegistry(): SyntaxRegistry {
	const ids = activePluginIds();
	const key = ids.join("|");
	if (cached?.key === key) return cached.registry;
	const registry = createSyntaxRegistry(registrationsOf(ids));
	cached = { key, registry };
	return registry;
}
