/*
 * `usePlugin`, `usePluginVersion` and `usePluginAccess` for a plugin's Svelte components: call them while
 * the component initialises. They read the host's access from the component context; without a host (for
 * example in a component test that renders a component alone) every plugin is absent.
 */
import { getContext } from "svelte";
import {
	createActionsClient,
	type ActionsClient,
	type PluginActions,
} from "../plugin/actions-client.ts";
import type {
	ExportsOf,
	PluginAccess,
	PluginClientExports,
	VersionOption,
} from "../plugin/exports.ts";
import type { PluginId } from "../plugin/id.ts";
import {
	type ClientAccess,
	RUNTIME_CONTEXT,
	SCOPE_CONTEXT,
} from "./runtime.ts";

export interface UsePluginOptions {
	/** A range, or `true`, `null` or `"*"` for any version. Omitted: the range the consumer declares. */
	version?: VersionOption;
}

/** The host's access for the component being initialised; `undefined` outside a host. */
function accessInComponent(): PluginAccess<PluginClientExports> | undefined {
	const runtime = getContext<ClientAccess | undefined>(RUNTIME_CONTEXT);
	return runtime?.access(getContext<PluginId | undefined>(SCOPE_CONTEXT));
}

/**
 * The client exports of plugin `id`, or `undefined` when it is absent, disabled or its version is
 * outside the effective range. Call it while the component initialises.
 */
export function usePlugin<Id extends PluginId>(
	id: Id,
	options?: UsePluginOptions,
): ExportsOf<PluginClientExports, Id> | undefined {
	return accessInComponent()?.get(id, options);
}

/** The installed and enabled version of plugin `id`, whatever the ranges; `undefined` if absent. */
export function usePluginVersion(id: PluginId): string | undefined {
	return accessInComponent()?.version(id);
}

/**
 * The typed client of a plugin's actions on a host's runtime, for code that is no component, such as an extension of
 * the editors. Without a host a call rejects.
 */
export function actionsClientOf<Id extends keyof PluginActions & string>(
	runtime: ClientAccess | undefined,
	id: Id,
): ActionsClient<PluginActions[Id]> {
	return createActionsClient(id, (plugin, name, input) =>
		runtime?.callAction === undefined
			? Promise.reject(new Error("No host runs this component"))
			: runtime.callAction(plugin as PluginId, name, input),
	);
}

/**
 * The typed client of a plugin's actions, for a component of that plugin (or of a dependant): each call
 * is validated and permission-checked on the server. Call it while the component initialises, and the actions
 * only in the browser: in `onMount`, an effect or a handler, not while the page is rendered. Outside a
 * host (a component test that renders a component alone) a call rejects.
 */
export function usePluginActions<Id extends keyof PluginActions & string>(
	id: Id,
): ActionsClient<PluginActions[Id]> {
	return actionsClientOf(
		getContext<ClientAccess | undefined>(RUNTIME_CONTEXT),
		id,
	);
}

/** Every plugin is absent: the access outside a host. */
const absentAccess: PluginAccess<PluginClientExports> = {
	get: () => undefined,
	version: () => undefined,
	satisfies: () => false,
};

/**
 * The access of the component being initialised, kept for later reads, so a plugin reference can follow
 * the enablement: `const access = usePluginAccess(); const other = $derived(access.get("x"));`.
 * `usePlugin` reads the component's context, which exists only while the component initialises, so a
 * `$derived` that runs later cannot call it. This access does not read the context again. The host's
 * runtime of a page is fixed, so the value follows the enablement on the next page load.
 */
export function usePluginAccess(): PluginAccess<PluginClientExports> {
	return accessInComponent() ?? absentAccess;
}
