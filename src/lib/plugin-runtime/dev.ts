/*
 * Development only: lets the Vite plugin (server/vite-plugins.ts) run one plugin's server setup again
 * in this process when its server entry changes. `installDevReload` is called from `hooks.server.ts`
 * under `import.meta.env.DEV`, so a production build neither installs nor contains it. The hook is
 * published on `globalThis` because the Vite plugin runs in the same process but outside the app's
 * module graph.
 */
import type { SetupEntry } from "@tingbok/plugin-sdk/runtime";
import { reloadServerEntry } from "./live.ts";

/** The key of the development hook on `globalThis` (`Symbol.for`, so every module instance finds it). */
export const DEV_RELOAD_KEY = Symbol.for("tingbok.dev.reload");

/** What the Vite plugin calls. The result is the reason a setup failed, or undefined. */
export type DevReload = {
	reloadServer(entry: SetupEntry): Promise<string | undefined>;
};

/** Publishes the development hook; calling it again replaces the previous one. */
export function installDevReload(): void {
	(globalThis as Record<symbol, DevReload>)[DEV_RELOAD_KEY] = {
		reloadServer: (entry) => reloadServerEntry(entry),
	};
}
