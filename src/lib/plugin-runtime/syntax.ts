/*
 * The syntax registry of this instance: core's contributions plus the contributions of the plugins
 * that run, dependencies first. It is rebuilt when the set of running plugins changes, so a plugin
 * enabled or disabled on any instance (through the bus) changes what the indexer, the editors' server
 * parts, publishing and the exports see.
 */
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import type { IdentityAssign, PluginId } from "@tingbok/plugin-sdk";
import { bundled } from "./bundled.ts";
import { parse } from "#lib/syntax/parse.ts";
import { indexableTree } from "../server/indexer/project.ts";
import { activePluginIds, registrations } from "./instance.ts";
import {
	type SyntaxEntry,
	registrationsOf as registrationsFrom,
} from "./registrations.ts";

let cached: { key: string; registry: SyntaxRegistry } | undefined;

/**
 * The registration of every running plugin that contributes syntax, in dependency order, from this
 * build's bundled entries (or the given ones). See `registrations.ts`.
 */
export function registrationsOf(
	ids: readonly string[],
	entries: readonly SyntaxEntry[] = bundled,
	serverAssign: (id: string) => IdentityAssign | undefined = () => undefined,
) {
	return registrationsFrom(ids, entries, serverAssign);
}

/** A protocol's text as the parsed tree the plugin reader gives, parsed with the live registry. */
export function parsedTreeOf(text: string) {
	const registry = liveSyntaxRegistry();
	return indexableTree(parse(text, registry.parseOptions), registry);
}

/** The live registry: core alone when no plugin contributes syntax, otherwise core plus the running plugins. */
export function liveSyntaxRegistry(): SyntaxRegistry {
	const ids = activePluginIds();
	const key = ids.join("|");
	if (cached?.key === key) return cached.registry;
	const registry = createSyntaxRegistry(
		registrationsOf(ids, bundled, (id) =>
			registrations.identityAssignOf(id as PluginId),
		),
	);
	cached = { key, registry };
	return registry;
}
