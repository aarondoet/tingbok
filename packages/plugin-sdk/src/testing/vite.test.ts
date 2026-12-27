import { join } from "node:path";
import type { Plugin, UserConfig } from "vite";
import { describe, expect, it } from "vitest";
import {
	messageModule,
	pluginTesting,
	SHIPPED_CATALOGUE,
	NAVIGATION_STUB,
	PATHS_STUB,
	testingConfig,
	THEME_STYLESHEET,
} from "./vite.ts";

const generated = "/repo/src/lib/i18n/generated";

/** The hooks of the plugin, called as Vite calls them (a plain function here). */
function hooksOf(plugin: Plugin) {
	return {
		config: plugin.config as unknown as () => UserConfig,
		resolveId: plugin.resolveId as unknown as (
			id: string,
		) => string | undefined,
	};
}

describe("messageModule", () => {
	it("maps a message import to its module in the compiled catalogue", () => {
		expect(messageModule(generated, "virtual:i18n/m/ui_close")).toBe(
			join(generated, "m", "ui_close.js"),
		);
	});

	it("resolves a relative catalogue folder against the working directory", () => {
		expect(messageModule("generated", "virtual:i18n/m/ui_close")).toBe(
			join(process.cwd(), "generated", "m", "ui_close.js"),
		);
	});

	it("leaves every other import to Vite", () => {
		expect(messageModule(generated, "vitest")).toBeUndefined();
		expect(messageModule(generated, "./Button.svelte")).toBeUndefined();
	});
});

describe("testingConfig", () => {
	it("aliases SvelteKit's modules of the form to the shipped stubs, and no other", () => {
		const config = testingConfig() as {
			resolve: { alias: { find: RegExp; replacement: string }[] };
		};
		const stubFor = (id: string) =>
			config.resolve.alias.find(({ find }) => find.test(id))?.replacement;
		expect(stubFor("$app/navigation")).toBe(NAVIGATION_STUB);
		expect(stubFor("$app/paths")).toBe(PATHS_STUB);
		expect(stubFor("$app/state")).toBeUndefined();
	});

	it("compiles the SDK's Svelte files instead of loading them in Node", () => {
		const config = testingConfig() as {
			test: { server: { deps: { inline: RegExp[] } } };
		};
		const [inline] = config.test.server.deps.inline;
		expect(
			inline?.test("/node_modules/@tingbok/plugin-sdk/dist/ui/Button.svelte"),
		).toBe(true);
		expect(
			inline?.test(
				"/node_modules/@aarondoet/svelte-enhanced-form/dist/Form.svelte",
			),
		).toBe(true);
		expect(inline?.test("/node_modules/valibot/dist/index.js")).toBe(false);
	});

	it("processes the theme stylesheet and no other", () => {
		const include = (
			testingConfig() as { test: { css: { include: RegExp[] } } }
		).test.css.include;
		const processed = (path: string) => include.some((rule) => rule.test(path));
		expect(
			processed("/node_modules/@tingbok/plugin-sdk/src/ui/theme.css"),
		).toBe(true);
		expect(processed("/src/ui/Button.css")).toBe(false);
		expect(THEME_STYLESHEET.test("theme.css")).toBe(true);
	});
});

describe("pluginTesting", () => {
	it("resolves the components' messages to the shipped catalogue by default", () => {
		const { resolveId } = hooksOf(pluginTesting({}));
		expect(resolveId("virtual:i18n/m/ui_close")).toBe(
			join(SHIPPED_CATALOGUE, "m", "ui_close.js"),
		);
	});

	it("names itself and adds the testing configuration", () => {
		const plugin = pluginTesting({ generatedDir: generated });
		expect(plugin.name).toBe("tingbok:plugin-testing");
		expect(hooksOf(plugin).config()).toEqual(testingConfig());
	});

	it("resolves message imports through the catalogue", () => {
		const { resolveId } = hooksOf(pluginTesting({ generatedDir: generated }));
		expect(resolveId("virtual:i18n/m/ui_close")).toBe(
			join(generated, "m", "ui_close.js"),
		);
		expect(resolveId("vitest")).toBeUndefined();
	});
});
