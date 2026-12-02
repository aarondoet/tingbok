import { defineConfig } from "vite";

/*
 * Bundles `npm run seed` (server/seed.ts) into .dev/seed/ (git- and docker-ignored). Seeds are
 * development-only demo data, so they never go into build/ or the image.
 */
export default defineConfig({
	build: {
		ssr: true,
		outDir: ".dev/seed",
		emptyOutDir: true,
		rollupOptions: {
			input: { seed: "server/seed.ts" },
			output: {
				entryFileNames: "[name].js",
				chunkFileNames: "[name]-[hash].js",
			},
		},
	},
	ssr: { noExternal: true, target: "node" },
});
