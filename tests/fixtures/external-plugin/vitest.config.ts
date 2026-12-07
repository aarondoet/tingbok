import { svelte } from "@sveltejs/vite-plugin-svelte";
import { pluginTesting } from "@tingbok/plugin-sdk/testing/vite";
import { defineConfig } from "vitest/config";

// The preset resolves the SDK's component texts to the catalogue the package ships.
export default defineConfig({
	plugins: [svelte(), pluginTesting({})],
	test: { include: ["tests/**/*.test.ts"] },
});
