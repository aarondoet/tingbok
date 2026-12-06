import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { collabDevServer } from "./server/vite-collab-dev.ts";
import { i18n } from "./server/vite-i18n.ts";
import { plugins as tingbokPlugins } from "./server/vite-plugins.ts";
import { testRoutes } from "./server/vite-test-routes.ts";
import { mockOidcDev } from "./tools/mock-oidc/src/vite.ts";

const { version } = JSON.parse(
	readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as {
	version: string;
};

export default defineConfig({
	define: { __APP_VERSION__: JSON.stringify(version) },
	plugins: [
		testRoutes(),
		i18n(),
		tingbokPlugins(),
		tailwindcss(),
		collabDevServer(),
		mockOidcDev(),
		sveltekit({
			adapter: adapter(),
			compilerOptions: { runes: true, experimental: { async: true } },
			experimental: { remoteFunctions: true },
		}),
	],
});
