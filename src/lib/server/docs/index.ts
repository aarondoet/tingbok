/*
 * The documentation this instance serves at `/docs`: core's pages (`docs/<locale>/*.md`) and the guides of the
 * plugins that run, built into the app. The library is derived from the build and the set of running plugins
 * alone, so every instance serves the same pages; it is built again when that set changes.
 */
import { docs as pluginFiles } from "virtual:plugins/docs";
import type { PluginId } from "@tingbok/plugin-sdk";
import { generatedPart, type PluginTexts } from "#lib/docs/generated.ts";
import {
	createDocsLibrary,
	type DocFile,
	type DocsLibrary,
	pluginDocsHref,
} from "#lib/docs/library.ts";
import { CORE_SOURCE } from "@tingbok/plugin-sdk/runtime";
import { textInSources } from "#lib/i18n/runtime.ts";
import { bundled, sourceOf } from "#lib/plugin-runtime/bundled.ts";
import { activePluginIds } from "#lib/plugin-runtime/instance.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";

const coreFiles: readonly DocFile[] = Object.entries(
	import.meta.glob<string>(
		["../../../../docs/en/*.md", "../../../../docs/de/*.md"],
		{ query: "?raw", import: "default", eager: true },
	),
).map(([path, text]) => {
	const [locale, name] = path.split("/").slice(-2) as [string, string];
	return { locale, page: name.slice(0, -".md".length), text };
});

/** The texts of the bundled plugins, resolved in the language of the page. */
const texts: PluginTexts = {
	title: (plugin, locale) =>
		texts.text(
			plugin,
			bundled.find(({ id }) => id === plugin)!.manifest.title,
			locale,
		),
	guide: (plugin) =>
		pluginFiles.some((file) => file.plugin === plugin)
			? pluginDocsHref(plugin)
			: undefined,
	text: (plugin, message, locale) =>
		textInSources(message, [sourceOf(plugin as PluginId)!, CORE_SOURCE], {
			locale,
		}),
};

let cached: { key: string; library: DocsLibrary } | undefined;

/** The documentation of core and of the plugins that run now. */
export function docsLibrary(): DocsLibrary {
	const ids = activePluginIds();
	const key = ids.join("|");
	if (cached?.key === key) return cached.library;
	const registry = liveSyntaxRegistry();
	const library = createDocsLibrary({
		files: [
			...coreFiles,
			...pluginFiles.filter(({ plugin }) =>
				(ids as readonly string[]).includes(plugin),
			),
		],
		generated: (part, locale) => generatedPart(part, locale, registry, texts),
	});
	cached = { key, library };
	return library;
}
