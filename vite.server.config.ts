import { defineConfig } from "vite";

/*
 * Bundles the Node entries after `vite build`:
 * - server.js: the custom HTTP server (server/index.ts). It imports nothing from src/lib (see
 *   docs/adr/0002-server-entry.md), only adapter-node's handler, which stays external and is
 *   loaded from next to the output.
 * - config-check.js, migrate.js, audit-purge.js: command-line entries; they run in their own
 *   process, so their copy of the configuration module is not a second instance inside the server.
 */
const HANDLER = /build\/handler\.js$/;

export default defineConfig({
	build: {
		ssr: true,
		outDir: "build",
		emptyOutDir: false,
		rollupOptions: {
			input: {
				server: "server/index.ts",
				"config-check": "server/config-check.ts",
				migrate: "server/migrate.ts",
				"audit-purge": "server/audit-purge.ts",
			},
			external: [HANDLER],
			output: {
				entryFileNames: "[name].js",
				chunkFileNames: "cli-chunks/[name]-[hash].js",
				paths: (id) => (HANDLER.test(id) ? "./handler.js" : id),
			},
		},
	},
	ssr: { noExternal: true, target: "node" },
});
