import { defineConfig } from "vite";

/*
 * Bundles the custom Node entry (server/index.ts) after `vite build`.
 * The entry imports nothing from src/lib (see docs/adr/0002-server-entry.md), only
 * adapter-node's handler, which stays external and is loaded from next to the output.
 */
const HANDLER = /build\/handler\.js$/;

export default defineConfig({
	build: {
		ssr: "server/index.ts",
		outDir: "build",
		emptyOutDir: false,
		rollupOptions: {
			external: [HANDLER],
			output: {
				entryFileNames: "server.js",
				paths: (id) => (HANDLER.test(id) ? "./handler.js" : id),
			},
		},
	},
	ssr: { noExternal: true, target: "node" },
});
