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
import type {
	IdentityAssign,
	IdentityRequest,
	PluginId,
} from "@tingbok/plugin-sdk";
import { bundled } from "./bundled.ts";
import { activePluginIds, registrations } from "./instance.ts";

let cached: { key: string; registry: SyntaxRegistry } | undefined;

/**
 * The registration of every running plugin that contributes syntax, in dependency order. An identity
 * whose server part the plugin registered answers through that handler; the manifest's `assign` is the fallback.
 */
export function registrationsOf(
	ids: readonly string[],
	entries: typeof bundled = bundled,
	serverAssign: (id: string) => IdentityAssign | undefined = () => undefined,
): Registration[] {
	return ids.flatMap((id) => {
		const contribution = entries.find((entry) => entry.id === id)?.manifest
			.syntax;
		if (contribution === undefined) return [];
		const identity = contribution.identity;
		if (identity === undefined) return [{ pluginId: id, contribution }];
		// Looked up at each call: a handler registered after the registry was built still answers.
		const withServer = {
			...identity,
			assign: (request: IdentityRequest) =>
				(serverAssign(id) ?? identity.assign)(request),
		};
		return [
			{ pluginId: id, contribution: { ...contribution, identity: withServer } },
		];
	});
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
