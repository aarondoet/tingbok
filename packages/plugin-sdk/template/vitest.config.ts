import { svelte } from "@sveltejs/vite-plugin-svelte";
import { pluginTesting } from "@tingbok/plugin-sdk/testing/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// The preset resolves the SDK's component texts to the catalogue the package ships.
	plugins: [
		// As the app compiles components: with `await` in them.
		svelte({ compilerOptions: { experimental: { async: true } } }),
		pluginTesting({}),
	],
	test: {
		include: ["tests/**/*.test.ts"],
		globalSetup: ["tests/database.ts"],
		hookTimeout: 120_000,
		testTimeout: 60_000,
	},
});
