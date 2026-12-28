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
import type { CallerExports } from "./exports.ts";
import { type PluginManifest, validateManifest } from "./manifest.ts";

/** Validates the manifest (an invalid one is a `ManifestValidationError`) and returns it typed. */
export function definePlugin<
	S extends SettingsSchemas,
	Env extends PluginEnvSchemas = PluginEnvSchemas,
	Secrets extends PluginEnvSchemas = PluginEnvSchemas,
>(manifest: PluginManifest<S, Env, Secrets>): PluginManifest<S, Env, Secrets> {
	return validateManifest(manifest);
}

/** The part of a manifest that `defineServer` reads to type `ctx.env` and `ctx.settings`: the schemas of both. */
export interface PluginEnvDeclaration<
	Env extends PluginEnvSchemas,
	Secrets extends PluginEnvSchemas,
	S extends SettingsSchemas = SettingsSchemas,
> {
	readonly env?: Env;
	readonly secrets?: Secrets;
	readonly settings?: S;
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
 * own permission, and hands the output to the page as its `data`. A parameter that the URL has several times,
 * such as ticked boxes with one name, arrives as one text with commas. `load` runs only when the URL has query
 * parameters; `initial` may name another action, which gets `{}` and answers a visit without any, for example
 * with the choices of a form. A refusal with a reason (`ActionAbort`) is shown on the page as a notice.
 */
export type PageLoads<A extends ActionDeclarations = ActionDeclarations> = {
	readonly [path: string]: {
		readonly load: keyof A & string;
		readonly initial?: keyof A & string;
	};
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

/**
 * A plugin's server entry. `manifest` is the plugin's manifest: its `env` and `secrets` type `ctx.env`, and a name
 * it does not declare is a type error. Its `settings` type `ctx.settings`. The host reads the manifest itself, so the entry does not need it to run.
 */
// No constraint on `E`: a setup that returns nothing must infer `void`, not the union of every plugin's exports
// (the constraint's fallback, which would leak into every plugin's API snapshot).
export function defineServer<
	S extends SettingsSchemas = SettingsSchemas,
	E = undefined,
	A extends ActionDeclarations = ActionDeclarations,
	Env extends PluginEnvSchemas = Record<never, never>,
	Secrets extends PluginEnvSchemas = Record<never, never>,
>(options: {
	manifest: PluginEnvDeclaration<Env, Secrets, S>;
	actions: A;
	pages?: PageLoads<A>;
	setup: Setup<ServerContext<S, A, PluginEnvOf<Env, Secrets>>, E>;
}): ServerEntry<S, E, A, PluginEnvOf<Env, Secrets>>;
export function defineServer(
	options: unknown,
): ServerEntry<SettingsSchemas, unknown> {
	const {
		actions,
		pages = {},
		setup,
	} = options as {
		actions: ActionDeclarations;
		pages?: PageLoads;
		setup: never;
	};
	for (const [path, { load, initial = load }] of Object.entries(pages)) {
		for (const action of [load, initial]) {
			if (!Object.hasOwn(actions, action)) {
				throw new Error(
					`The page ${path} loads ${action}, which is not a declared action`,
				);
			}
		}
	}
	return { kind: "server", actions, pages, setup };
}

/** A plugin's client entry: `setup` registers UI and may return exports (functions, components). */
export interface ClientEntry<E> {
	readonly kind: "client";
	readonly setup: Setup<ClientContext, E>;
}

// No constraint on `E`, as for `defineServer`.
export function defineClient<E = undefined>(
	setup: Setup<ClientContext, E>,
): ClientEntry<E> {
	return { kind: "client", setup };
}
