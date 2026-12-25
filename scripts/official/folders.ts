/*
 * The official plugins (`tingbok:`): the folders of the top-level `plugins/`, each an npm workspace with a
 * manifest, a version and a lockfile of its own. The app does not know them: they are built into an image
 * like any third-party plugin. Only the repository's scripts and tests read this list.
 *
 * No npm package is imported here: the release and changeset jobs run without `npm ci`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** Where the official plugins live. */
export const OFFICIAL_DIR = "plugins";

/** Fixtures in the shape of an official plugin, which take part in the checks and tests, never in a release. */
export const OFFICIAL_FIXTURES_DIR = "tests/fixtures/official-plugins";

/** The plugin folders directly under `dir`, relative to `root` and sorted; none when it does not exist. */
export function pluginFoldersIn(root: string, dir: string): string[] {
	if (!existsSync(join(root, dir))) return [];
	return readdirSync(join(root, dir), { withFileTypes: true })
		.filter(
			(entry) =>
				entry.isDirectory() &&
				existsSync(join(root, dir, entry.name, "package.json")),
		)
		.map((entry) => `${dir}/${entry.name}`)
		.sort();
}

/** The official plugins, as folders relative to `root`. */
export function officialPlugins(root: string): string[] {
	return pluginFoldersIn(root, OFFICIAL_DIR);
}

/** The official plugins and the fixtures that stand in for one, as folders relative to `root`. */
export function testedPlugins(root: string): string[] {
	return [
		...officialPlugins(root),
		...pluginFoldersIn(root, OFFICIAL_FIXTURES_DIR),
	];
}

/** The id an official plugin has by convention: its folder's name in the namespace `tingbok`. */
export const officialId = (folder: string): string =>
	`tingbok:${basename(folder)}`;

/** The npm name of an official plugin's package, which its changesets use. */
export const officialPackage = (folder: string): string =>
	`@tingbok/plugin-${basename(folder)}`;

/** The release tag of a plugin's version: `plugins/feeds/v1.2.0`. */
export const pluginTag = (folder: string, version: string): string =>
	`${folder}/v${version}`;

const TEST = /\.test\.(ts|js)$|^tests\/|^testing\.ts$/;

/** Whether a file of a plugin (relative to its folder) is a test or a test helper, which does not ship. */
export const isTestFile = (path: string): boolean => TEST.test(path);

/** The version literal of a manifest, which the release step rewrites; undefined unless there is exactly one. */
export function manifestVersion(text: string): string | undefined {
	const found = [...text.matchAll(/^\s*version: "([^"]+)",$/gm)];
	return found.length === 1 ? found[0]![1] : undefined;
}

/** A plugin's package.json, as far as the scripts read it. */
export type PluginPackageJson = {
	name?: string;
	version?: string;
	private?: boolean;
	dependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

export function readPluginPackageJson(dir: string): PluginPackageJson {
	return JSON.parse(
		readFileSync(join(dir, "package.json"), "utf8"),
	) as PluginPackageJson;
}
