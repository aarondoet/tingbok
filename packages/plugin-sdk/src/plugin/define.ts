/*
 * The authoring helpers: a plugin's `manifest.ts`, `server.ts` and `client.ts` each default-export
 * the result of one of them.
 */
import type {
	ActionDeclarations,
	ClientContext,
	ServerContext,
	SettingsSchemas,
} from "./context.ts";
import type {
	CallerExports,
	PluginClientExports,
	PluginExports,
} from "./exports.ts";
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
) =>
	| Exports
	| CallerExports<Exports>
	| void
	| Promise<Exports | CallerExports<Exports> | void>;

/** The actions of a server entry that declares none. */
export type NoActions = Record<never, never>;

/**
 * A plugin's server entry: `actions` declares the actions the host calls (their names and schemas,
 * typed for the client); `setup` defines them, registers hooks and routes, and may return exports.
 */
export interface ServerEntry<
	S extends SettingsSchemas,
	E,
	A extends ActionDeclarations = ActionDeclarations,
> {
	readonly kind: "server";
	readonly actions: A;
	readonly setup: Setup<ServerContext<S, A>, E>;
}

/** The server entry of a plugin that declares no actions. */
export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E extends PluginExports[keyof PluginExports] | undefined = undefined,
>(setup: Setup<ServerContext<S, NoActions>, E>): ServerEntry<S, E, NoActions>;
export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E extends PluginExports[keyof PluginExports] | undefined = undefined,
	A extends ActionDeclarations = ActionDeclarations,
>(options: {
	actions: A;
	setup: Setup<ServerContext<S, A>, E>;
}): ServerEntry<S, E, A>;
export function defineServer(
	options: unknown,
): ServerEntry<SettingsSchemas, unknown> {
	if (typeof options === "function") {
		return { kind: "server", actions: {}, setup: options as never };
	}
	const { actions, setup } = options as {
		actions: ActionDeclarations;
		setup: never;
	};
	return { kind: "server", actions, setup };
}

/** A plugin's client entry: `setup` registers UI and may return exports (functions, components). */
export interface ClientEntry<E> {
	readonly kind: "client";
	readonly setup: Setup<ClientContext, E>;
}

// No constraint on `E`: a setup that returns nothing must infer `void`, not the union of every plugin's client
// exports (the constraint's fallback, which would leak into every plugin's API snapshot).
export function defineClient<E = undefined>(
	setup: Setup<ClientContext, E>,
): ClientEntry<E> {
	return { kind: "client", setup };
}
