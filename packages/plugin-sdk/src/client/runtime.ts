/*
 * The contract between the host's client runtime and the browser helpers of this subpath. The host
 * puts one `ClientAccess` into the Svelte context under `RUNTIME_CONTEXT`, and the plugin whose
 * component is rendering under `SCOPE_CONTEXT` (absent for host components). The keys are
 * registered with `Symbol.for`, so every copy of the SDK in one bundle finds the same keys.
 */
import type { PluginAccess, PluginClientExports } from "../plugin/exports.ts";
import type { PluginId } from "../plugin/id.ts";

export const RUNTIME_CONTEXT = Symbol.for("tingbok.plugin-sdk.client-runtime");
export const SCOPE_CONTEXT = Symbol.for("tingbok.plugin-sdk.plugin-scope");

/**
 * Version-aware access to the client exports of the enabled plugins, for a component of `consumer`
 * (the plugin whose component asks; `undefined` for a host component). The declared range of the
 * consumer is the default range.
 */
export interface ClientAccess {
	access(consumer: PluginId | undefined): PluginAccess<PluginClientExports>;
	/** Runs an action of a plugin on the server (the host's `callPluginAction`); absent outside a host. */
	callAction?(plugin: PluginId, name: string, input: unknown): Promise<unknown>;
}
