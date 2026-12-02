import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { collabDevServer } from "./server/vite-collab-dev.ts";

const { version } = JSON.parse(
	readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as {
	version: string;
};

export default defineConfig({
	define: { __APP_VERSION__: JSON.stringify(version) },
	plugins: [
		collabDevServer(),
		sveltekit({
			adapter: adapter(),
			compilerOptions: { runes: true, experimental: { async: true } },
			experimental: { remoteFunctions: true },
		}),
	],
});
