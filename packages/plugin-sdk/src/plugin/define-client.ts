/*
 * `defineClient`, apart from `definePlugin`: every page runs the client entries, and only the editors need the
 * check of the manifests that `definePlugin` brings.
 */
import type { ClientContext } from "./context.ts";
import type { Setup } from "./define.ts";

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
