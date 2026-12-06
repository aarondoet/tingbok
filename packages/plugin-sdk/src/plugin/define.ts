/*
 * The authoring helpers: a plugin's `manifest.ts`, `server.ts` and `client.ts` each default-export
 * the result of one of them.
 */
import type {
	ClientContext,
	ServerContext,
	SettingsSchemas,
} from "./context.ts";
import type { PluginClientExports, PluginExports } from "./exports.ts";
import { type PluginManifest, validateManifest } from "./manifest.ts";

/** Validates the manifest (an invalid one is a `ManifestValidationError`) and returns it typed. */
export function definePlugin<S extends SettingsSchemas>(
	manifest: PluginManifest<S>,
): PluginManifest<S> {
	return validateManifest(manifest);
}

/** What `setup` may return: the plugin's public API, or nothing. */
type Setup<Ctx, Exports> = (
	ctx: Ctx,
) => Exports | void | Promise<Exports | void>;

/** A plugin's server entry: `setup` registers hooks, actions and routes, and may return exports. */
export interface ServerEntry<S extends SettingsSchemas, E> {
	readonly kind: "server";
	readonly setup: Setup<ServerContext<S>, E>;
}

/** A plugin's client entry: `setup` registers UI and may return exports (functions, components). */
export interface ClientEntry<E> {
	readonly kind: "client";
	readonly setup: Setup<ClientContext, E>;
}

export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E extends PluginExports[keyof PluginExports] | undefined = undefined,
>(setup: Setup<ServerContext<S>, E>): ServerEntry<S, E> {
	return { kind: "server", setup };
}

export function defineClient<
	E extends PluginClientExports[keyof PluginClientExports] | undefined =
		undefined,
>(setup: Setup<ClientContext, E>): ClientEntry<E> {
	return { kind: "client", setup };
}
