/*
 * The authoring helpers: a plugin's `manifest.ts`, `server.ts` and `client.ts` each default-export
 * the result of one of them.
 */
import type {
	ActionDeclarations,
	ClientContext,
	PluginEnvOf,
	PluginEnvSchemas,
	PluginEnvValues,
	ServerContext,
	SettingsSchemas,
} from "./context.ts";
import type { CallerExports, PluginExports } from "./exports.ts";
import { type PluginManifest, validateManifest } from "./manifest.ts";

/** Validates the manifest (an invalid one is a `ManifestValidationError`) and returns it typed. */
export function definePlugin<
	S extends SettingsSchemas,
	Env extends PluginEnvSchemas = PluginEnvSchemas,
	Secrets extends PluginEnvSchemas = PluginEnvSchemas,
>(manifest: PluginManifest<S, Env, Secrets>): PluginManifest<S, Env, Secrets> {
	return validateManifest(manifest);
}

/** The part of a manifest that `defineServer` reads to type `ctx.env`: its `env` and `secrets` schemas. */
export interface PluginEnvDeclaration<
	Env extends PluginEnvSchemas,
	Secrets extends PluginEnvSchemas,
> {
	readonly env?: Env;
	readonly secrets?: Secrets;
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
 * The data a client page of the plugin gets from the server, with no script needed: `pages` maps a page's
 * route path (the path `ctx.ui.route` registers, `/` for the page itself) to the declared action that
 * answers it. The host runs that action with the page's query parameters as its input, under the action's
 * own permission, and hands the output to the page as its `data`. The action runs only when the URL has
 * query parameters; a refusal with a reason (`ActionAbort`) is shown on the page as a notice.
 */
export type PageLoads<A extends ActionDeclarations = ActionDeclarations> = {
	readonly [path: string]: { readonly load: keyof A & string };
};

/**
 * A plugin's server entry: `actions` declares the actions the host calls (their names and schemas,
 * typed for the client); `setup` defines them, registers hooks and routes, and may return exports.
 * `pages` names the action that loads the data of a client page (see `PageLoads`).
 */
export interface ServerEntry<
	S extends SettingsSchemas,
	E,
	A extends ActionDeclarations = ActionDeclarations,
	Values extends PluginEnvValues = never,
> {
	readonly kind: "server";
	readonly actions: A;
	/**
	 * Typed by the names of `actions` where it is defined (`defineServer`). It is widened here to plain action
	 * names: `keyof A` is contravariant, so a typed entry would not be assignable to the generic entry.
	 */
	readonly pages: PageLoads;
	/**
	 * `Values` is the type of `ctx.env`. It defaults to `never`, which every entry is assignable to (a context
	 * whose `env` is `never` fits any other), so the host can hold entries of any plugin in one type.
	 */
	readonly setup: Setup<ServerContext<S, A, Values>, E>;
}

/** The server entry of a plugin that declares no actions. */
export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E extends PluginExports[keyof PluginExports] | undefined = undefined,
>(
	setup: Setup<ServerContext<S, NoActions>, E>,
): ServerEntry<S, E, NoActions, PluginEnvValues>;
export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E extends PluginExports[keyof PluginExports] | undefined = undefined,
	A extends ActionDeclarations = ActionDeclarations,
	Env extends PluginEnvSchemas = PluginEnvSchemas,
	Secrets extends PluginEnvSchemas = PluginEnvSchemas,
>(options: {
	/**
	 * The plugin's manifest. Its `env` and `secrets` type `ctx.env`; the host reads the manifest itself, so
	 * the entry does not need it to run.
	 */
	manifest?: PluginEnvDeclaration<Env, Secrets>;
	actions: A;
	pages?: PageLoads<A>;
	setup: Setup<ServerContext<S, A, PluginEnvOf<Env, Secrets>>, E>;
}): ServerEntry<S, E, A, PluginEnvOf<Env, Secrets>>;
export function defineServer(
	options: unknown,
): ServerEntry<SettingsSchemas, unknown> {
	if (typeof options === "function") {
		return { kind: "server", actions: {}, pages: {}, setup: options as never };
	}
	const {
		actions,
		pages = {},
		setup,
	} = options as {
		actions: ActionDeclarations;
		pages?: PageLoads;
		setup: never;
	};
	for (const [path, { load }] of Object.entries(pages)) {
		if (!Object.hasOwn(actions, load)) {
			throw new Error(
				`The page ${path} loads ${load}, which is not a declared action`,
			);
		}
	}
	return { kind: "server", actions, pages, setup };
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
