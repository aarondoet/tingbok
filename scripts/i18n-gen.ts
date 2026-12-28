/**
 * Compiles core's message catalogues and the plugins' (`plugins.config.ts`) into
 * `src/lib/i18n/generated`, and writes each plugin's `i18n.gen.js`, so that type checking works
 * without Vite. The dev server and the build do the same on their own.
 * Usage: node scripts/i18n-gen.ts
 */
import { plugins as configured } from "../plugins.config.ts";
import { formatDiagnostic, generateCore } from "../src/lib/i18n/compiler/fs.ts";
import {
	loadPluginFolders,
	messageSources,
	pluginEntries,
	EXAMPLE_PLUGINS,
	INSTALLED_ROADMAP_PLUGIN,
	ROADMAP_PLUGINS,
	SAMPLE_PLUGIN,
	SURFACE_PLUGIN,
	TEST_PACKS,
} from "../src/lib/plugin-runtime/build/sources.ts";
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";
import { testedPlugins } from "./official/folders.ts";

const root = process.cwd();
const folders = loadPluginFolders(root, pluginEntries(configured, process.env));
const result = generateCore(root, {
	extraSources: messageSources(folders, process.env),
});
for (const d of result.diagnostics) console.error(formatDiagnostic(d, root));
if (result.diagnostics.some((d) => d.level === "error")) process.exit(1);
// The sample plugin's, the language packs' and the official plugins' typed modules are written too, so that
// svelte-check sees them in a build that does not have them (their messages are compiled elsewhere).
for (const folder of [
	...folders,
	...loadPluginFolders(root, [
		SAMPLE_PLUGIN,
		...TEST_PACKS,
		SURFACE_PLUGIN,
		...ROADMAP_PLUGINS,
		INSTALLED_ROADMAP_PLUGIN,
		...EXAMPLE_PLUGINS,
		...testedPlugins(root),
	]),
]) {
	writePluginI18n(folder.dir);
}
console.log(
	`i18n:gen: ${result.files.size} files (${result.written.length} written, ${result.removed.length} removed).`,
);
