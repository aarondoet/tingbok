/*
 * `usePlugin` and `usePluginVersion` for a plugin's Svelte components: call them while the component
 * initialises. They read the host's access from the component context; without a host (for
 * example in a component test that renders a component alone) every plugin is absent.
 */
import { getContext } from "svelte";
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
