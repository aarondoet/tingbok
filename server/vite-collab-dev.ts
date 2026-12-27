import { isRunnableDevEnvironment, type Plugin } from "vite";
import { registeredUpgradeHandler } from "./upgrade.ts";

/**
 * Dev-only: forwards WebSocket upgrades for the app's sockets to the handler the app registers.
 * The app's hooks are loaded through Vite's SSR module runner, so they are the same module instance
 * SvelteKit's dev SSR uses. Vite's own HMR socket is left alone.
 */
export function collabDevServer(): Plugin {
	return {
		name: "tingbok:collab-dev",
		apply: "serve",
		configureServer(server) {
			const ssr = server.environments.ssr;
			if (!isRunnableDevEnvironment(ssr)) return;
			server.httpServer?.on("upgrade", async (req, socket, head) => {
				if (!/^\/(collab|live)\b/.test(req.url ?? "")) return;
				const hooks = await ssr.runner.import<{ init?: () => unknown }>(
					"/src/hooks.server.ts",
				);
				await hooks.init?.();
				const { remoteAddress } = req.socket;
				if (!registeredUpgradeHandler()?.(req, socket, head, remoteAddress)) {
					socket.destroy();
				}
			});
		},
	};
}
