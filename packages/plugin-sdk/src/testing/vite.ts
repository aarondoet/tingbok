/*
 * The Vite and Vitest preset for plugin tests (`@tingbok/plugin-sdk/testing/vite`). The SDK's UI
 * components import their own messages as `virtual:i18n/m/<key>` and their styles from
 * `ui/theme.css`; outside the host, neither resolves on its own. The preset maps the message imports
 * onto a compiled core catalogue the caller supplies, and makes Vitest process the theme, so the
 * components render with the design tokens in component tests.
 *
 * ```ts
 * // vitest.config.ts of a plugin
 * import { pluginTesting } from "@tingbok/plugin-sdk/testing/vite";
 * export default defineConfig({ plugins: [pluginTesting({ generatedDir: "../../src/lib/i18n/generated" })] });
 * ```
 *
 * Only the type of Vite's `Plugin` is imported, so the preset needs no runtime dependency on Vite.
 */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, UserConfig } from "vite";

export interface PluginTestingOptions {
	/**
	 * The folder of the compiled core messages, which holds `m/<key>.js` for each message. Defaults to
	 * the catalogue the package ships beside this preset (the SDK's own component texts).
	 */
	generatedDir?: string;
}

/** The catalogue shipped with the package: `dist/catalogue`, beside `dist/testing/vite.js`. */
export const SHIPPED_CATALOGUE = fileURLToPath(
	new URL("../catalogue", import.meta.url),
);

/** The import prefix the SDK's components use for their messages. */
export const MESSAGE_PREFIX = "virtual:i18n/m/";

/** The packages whose `.svelte` files Vitest compiles (the SDK and the form its settings use). */
export const SVELTE_PACKAGES =
	/@tingbok\/plugin-sdk|@aarondoet\/svelte-enhanced-form/;

/** SvelteKit's navigation, as no-ops (`$app/navigation`), for the form's unsaved-changes guard. */
export const NAVIGATION_STUB = fileURLToPath(
	new URL("./app-navigation.js", import.meta.url),
);

/** SvelteKit's paths (`$app/paths`), for the same guard. */
export const PATHS_STUB = fileURLToPath(
	new URL("./app-paths.js", import.meta.url),
);

/** The theme's stylesheet, processed by Vitest so the components get its tokens. */
export const THEME_STYLESHEET = /theme\.css$/;

/**
 * The message module of an import (`virtual:i18n/m/<key>`) in the compiled catalogue, or `undefined`
 * for any other import.
 */
export function messageModule(
	generatedDir: string,
	id: string,
): string | undefined {
	if (!id.startsWith(MESSAGE_PREFIX)) return undefined;
	return join(
		resolve(generatedDir),
		"m",
		`${id.slice(MESSAGE_PREFIX.length)}.js`,
	);
}

/** The Vitest configuration the preset adds: the theme stylesheet is processed, not stubbed. */
export function testingConfig(): UserConfig {
	// Vitest's `test` block is not part of Vite's `UserConfig` type unless Vitest is loaded. The SDK's
	// components and the form they use ship `.svelte` files, which Node cannot load: Vite compiles them.
	return {
		resolve: {
			alias: [
				{ find: /^\$app\/navigation$/, replacement: NAVIGATION_STUB },
				{ find: /^\$app\/paths$/, replacement: PATHS_STUB },
			],
		},
		test: {
			css: { include: [THEME_STYLESHEET] },
			server: { deps: { inline: [SVELTE_PACKAGES] } },
		},
	} as UserConfig;
}

/** The Vite plugin: message imports resolve to the catalogue, and the theme is processed in tests. */
export function pluginTesting(options: PluginTestingOptions): Plugin {
	return {
		name: "tingbok:plugin-testing",
		config: () => testingConfig(),
		resolveId: (id) =>
			messageModule(options.generatedDir ?? SHIPPED_CATALOGUE, id),
	};
}
