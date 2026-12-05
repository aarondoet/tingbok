/**
 * What the app tells the custom server entry (server/index.ts) about its lifecycle. The app sets
 * these in `hooks.server.ts` `init()`; the entry reads them after loading the handler. The entry
 * imports nothing from src/lib (docs/adr/0002-server-entry.md), so the registry is a global symbol.
 */

export type Lifecycle = {
	/** False for an instance that runs jobs only (`WORKER_ONLY`): it must not listen. */
	listen: boolean;
	/** Drains the instance: stops the jobs and the listeners' work, closes the database. */
	shutdown: () => Promise<void>;
};

export const LIFECYCLE = Symbol.for("tingbok.lifecycle");

type Registry = { [LIFECYCLE]?: Lifecycle };

export function registerLifecycle(lifecycle: Lifecycle): void {
	(globalThis as Registry)[LIFECYCLE] = lifecycle;
}

/** The app's lifecycle, or undefined when `init()` has not run. */
export function registeredLifecycle(): Lifecycle | undefined {
	return (globalThis as Registry)[LIFECYCLE];
}
