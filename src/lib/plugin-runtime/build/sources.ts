/*
 * Which plugin folders a build includes, and the message sources they add. The tracked
 * `plugins.config.ts` lists the built-ins; the sample plugin is added only in test builds
 * (`TINGBOK_TEST_ROUTES=1`), like the other test-only fixtures.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { SourceDirs } from "#lib/i18n/compiler/fs.ts";
import {
	PLUGIN_FOLDERS,
	type PluginPackage,
	pluginMessagePrefix,
	readPluginPackage,
} from "@tingbok/plugin-sdk/tooling";

/**
 * The message source id of a plugin, from its place among the plugin folders (core is 0). The
 * build and the runtime both use it, so the source of a plugin is known without a lookup table.
 */
export const pluginSourceId = (folderIndex: number): number => folderIndex + 1;

/** The sample plugin, a workspace folder compiled into test builds only. */
export const SAMPLE_PLUGIN = "tests/fixtures/plugins/sample";

/**
 * Two language packs (only `translations/sv.json`, which adds the Swedish locale), compiled into test
 * builds only: their enablement, priority and availability are tested through two instances.
 */
export const TEST_PACKS = [
	"tests/fixtures/plugins/pack-a",
	"tests/fixtures/plugins/pack-b",
] as const;

/**
 * The plugin that uses every extension point of the SDK once, compiled into test builds only. It starts
 * disabled, so a test that needs it enables it.
 */
export const SURFACE_PLUGIN = "tests/fixtures/plugins/example-surface";

/**
 * Small prototypes of planned plugins, written like those of external developers: they use only what the SDK's package
 * offers. They are compiled into test builds only, and start disabled.
 */
export const ROADMAP_PLUGINS = [
	"tests/fixtures/plugins/roadmap-import",
	"tests/fixtures/plugins/roadmap-chat",
	"tests/fixtures/plugins/roadmap-suggest",
] as const;

/**
 * The prototype that builds on an official plugin. No build of this repository has that one, so the image builder
 * installs both (`npm run official:install`), as it does for an operator.
 */
export const INSTALLED_ROADMAP_PLUGIN = "tests/fixtures/plugins/roadmap-poll";

/**
 * The testkit's example plugins, fixtures of the repository's tests only. Their typed message modules
 * are written for type checking, as the sample's are, so the typecheck needs no build.
 */
export const EXAMPLE_PLUGINS = [
	"tests/fixtures/plugins/example-hello",
	"tests/fixtures/plugins/example-consumer",
	"tests/fixtures/plugins/example-lib-v1",
	"tests/fixtures/plugins/example-lib-v2",
	"tests/fixtures/plugins/example-lang-fr",
	"tests/fixtures/plugins/example-ja-only",
	"tests/fixtures/plugins/example-leaky",
] as const;

/** A French translation of core, compiled into test builds only (the e2e language picker). */
export const TEST_TRANSLATIONS = "tests/fixtures/i18n/sources/fr";

export type PluginFolder = PluginPackage & {
	messagesDir: string;
	translationsDir: string;
	/** The plugin's Drizzle folder, when it has one. */
	migrationsDir: string | undefined;
};

/**
 * The entries of a build: the configured plugins, plus the test-only plugins in test builds. Each
 * entry is a plugin folder (relative to the repository root) or an npm package name.
 */
export function pluginEntries(
	configured: readonly string[],
	env: Record<string, string | undefined>,
): string[] {
	return env.TINGBOK_TEST_ROUTES === "1"
		? [
				...configured,
				SAMPLE_PLUGIN,
				...TEST_PACKS,
				SURFACE_PLUGIN,
				...ROADMAP_PLUGINS,
			]
		: [...configured];
}

/**
 * Resolves an entry to its plugin folder: a folder with a package.json (relative to the root, or
 * absolute, as the development `path:` entries are), or an npm package.
 */
function folderOf(root: string, entry: string): string {
	if (existsSync(resolve(root, entry, "package.json"))) {
		return resolve(root, entry);
	}
	const requireFromRoot = createRequire(join(root, "package.json"));
	return dirname(requireFromRoot.resolve(`${entry}/package.json`));
}

/** The plugin folders of the entries, in order. Throws for an entry that is not a plugin. */
export function loadPluginFolders(
	root: string,
	entries: readonly string[],
): PluginFolder[] {
	return entries.map((entry) => {
		const pkg = readPluginPackage(folderOf(root, entry));
		const migrations = join(pkg.dir, PLUGIN_FOLDERS.migrations);
		return {
			...pkg,
			messagesDir: join(pkg.dir, PLUGIN_FOLDERS.messages),
			translationsDir: join(pkg.dir, PLUGIN_FOLDERS.translations),
			migrationsDir: existsSync(migrations) ? migrations : undefined,
		};
	});
}

/**
 * The message sources of the plugins (ids 1 and up, in order) and, in test builds, the French
 * translation of core after them.
 */
export function messageSources(
	folders: readonly PluginFolder[],
	env: Record<string, string | undefined>,
): SourceDirs[] {
	const sources: SourceDirs[] = folders.map((folder, index) => ({
		id: pluginSourceId(index),
		prefix: pluginMessagePrefix(folder.id),
		messages: folder.messagesDir,
		translations: folder.translationsDir,
	}));
	if (env.TINGBOK_TEST_ROUTES === "1") {
		sources.push({
			id: pluginSourceId(folders.length),
			translations: TEST_TRANSLATIONS,
		});
	}
	return sources;
}
