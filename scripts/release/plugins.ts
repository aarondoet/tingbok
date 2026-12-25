/*
 * The releases of the official plugins (`plugins/`): each has its own version, changelog and tag
 * `plugins/<name>/vX.Y.Z`. Changesets raises the version in package.json; the manifest, the lockfile and the
 * API snapshot carry it too.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	manifestVersion,
	officialPlugins,
	pluginTag,
	readPluginPackageJson,
} from "../official/folders.ts";
import { extractSection } from "./notes.ts";

export type PluginRelease = {
	/** The plugin's folder, relative to the repository's root. */
	folder: string;
	version: string;
	tag: string;
};

/** Every official plugin with its current version, by folder. */
export function pluginVersions(root: string): Map<string, PluginRelease> {
	return new Map(
		officialPlugins(root).map((folder) => {
			const version = readPluginPackageJson(join(root, folder)).version!;
			return [folder, { folder, version, tag: pluginTag(folder, version) }];
		}),
	);
}

/** Writes a plugin's new version into its manifest, its lockfile and its API snapshot. */
export function syncPluginVersion(
	dir: string,
	{ from, to }: { from: string; to: string },
): void {
	const manifest = join(dir, "manifest.ts");
	const text = readFileSync(manifest, "utf8");
	if (manifestVersion(text) !== from)
		throw new Error(`${manifest} does not have the version ${from}`);
	writeFileSync(
		manifest,
		text.replace(`version: "${from}",`, `version: "${to}",`),
	);
	for (const name of ["package-lock.json", "api.snapshot.json"]) {
		const file = join(dir, name);
		const json = JSON.parse(readFileSync(file, "utf8")) as {
			version: string;
			packages?: Record<string, { version: string }>;
		};
		json.version = to;
		if (json.packages) json.packages[""]!.version = to;
		writeFileSync(file, `${JSON.stringify(json, null, "\t")}\n`);
	}
}

/**
 * The plugins that a release commit gave a new version: those whose version differs from the one before it.
 * A plugin that is new in the commit is not released yet.
 */
export function releasedPlugins(
	root: string,
	versionBefore: (folder: string) => string | undefined,
): PluginRelease[] {
	return [...pluginVersions(root).values()].filter(({ folder, version }) => {
		const before = versionBefore(folder);
		return before !== undefined && before !== version;
	});
}

/** The plugin a release tag names, or undefined when it names none of the repository's current versions. */
export function pluginOfTag(
	root: string,
	tag: string,
): PluginRelease | undefined {
	return [...pluginVersions(root).values()].find(
		(plugin) => plugin.tag === tag,
	);
}

/** The changelog section of a plugin's current version, or undefined when there is none. */
export function pluginNotes(
	root: string,
	{ folder, version }: PluginRelease,
): string | undefined {
	const changelog = join(root, folder, "CHANGELOG.md");
	return existsSync(changelog)
		? extractSection(readFileSync(changelog, "utf8"), version)
		: undefined;
}
