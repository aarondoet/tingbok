/**
 * `npm run release:version [-- --bump major|minor|patch] [--no-lock]`: applies the pending
 * changesets: bumps the versions of the app and of the official plugins they name, writes each one's
 * CHANGELOG.md (upgrade notes first) and syncs package-lock.json. `--bump` raises the app's bump to at
 * least that level (it adds a changeset without text). Prints the release tags, one per line and the
 * app's first; exits with 3 when there is nothing to release.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { moveUpgradeNotes } from "./notes.ts";
import {
	type PluginRelease,
	pluginVersions,
	syncPluginVersion,
} from "./plugins.ts";

const BUMPS = ["major", "minor", "patch"] as const;
type Bump = (typeof BUMPS)[number];

/** The repository whose node_modules provide the Changesets CLI (also when run in a copy). */
const toolRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function parseArgs(argv: string[]): { bump?: Bump; lock: boolean } {
	const bumpIndex = argv.indexOf("--bump");
	const bump = bumpIndex === -1 ? undefined : argv[bumpIndex + 1];
	if (bump !== undefined && bump !== "" && !BUMPS.includes(bump as Bump)) {
		throw new Error(`--bump must be one of ${BUMPS.join(", ")}, got "${bump}"`);
	}
	return {
		bump: (bump || undefined) as Bump | undefined,
		lock: !argv.includes("--no-lock"),
	};
}

/** The changeset files waiting to be released (everything in .changeset except its README). */
export function pendingChangesets(cwd: string): string[] {
	return readdirSync(join(cwd, ".changeset")).filter(
		(name) => name.endsWith(".md") && name !== "README.md",
	);
}

function readVersion(cwd: string): string {
	return (
		JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
			version: string;
		}
	).version;
}

/**
 * The plugin SDK is released with the app (its tarball is `plugin-sdk-<version>.tgz` under the app's
 * release), so its package.json carries the app version. Changesets does not bump it: it is private.
 */
export function syncSdkVersion(cwd: string, appVersion: string): void {
	const file = join(cwd, "packages", "plugin-sdk", "package.json");
	const manifest = JSON.parse(readFileSync(file, "utf8")) as {
		version: string;
	};
	if (manifest.version === appVersion) return;
	manifest.version = appVersion;
	writeFileSync(file, `${JSON.stringify(manifest, null, "\t")}\n`);
}

/** What a release consists of: the app's new version, if it has one, and the plugins with a new version. */
export type Release = { app?: string; plugins: PluginRelease[] };

/** Moves the upgrade notes of a changelog's newest version to its top. */
function tidyChangelog(dir: string): void {
	const changelog = join(dir, "CHANGELOG.md");
	if (!existsSync(changelog)) return;
	writeFileSync(changelog, moveUpgradeNotes(readFileSync(changelog, "utf8")));
}

/** The release tags, the app's first. */
export function releaseTags({ app, plugins }: Release): string[] {
	return [
		...(app === undefined ? [] : [`v${app}`]),
		...plugins.map((plugin) => plugin.tag),
	];
}

export function version(
	cwd: string,
	options: { bump?: Bump; lock: boolean },
): Release | undefined {
	const before = readVersion(cwd);
	const pluginsBefore = pluginVersions(cwd);
	if (!options.bump && pendingChangesets(cwd).length === 0) return undefined;
	if (options.bump) {
		const file = join(
			cwd,
			".changeset",
			`release-bump-${randomBytes(4).toString("hex")}.md`,
		);
		writeFileSync(file, `---\n"tingbok": ${options.bump}\n---\n`);
	}
	execFileSync(
		process.execPath,
		[join(toolRoot, "node_modules/@changesets/cli/bin.js"), "version"],
		{
			cwd,
			stdio: ["ignore", "ignore", "inherit"],
		},
	);
	const after = readVersion(cwd);
	const plugins = [...pluginVersions(cwd).values()].filter(
		(plugin) => plugin.version !== pluginsBefore.get(plugin.folder)?.version,
	);
	if (after === before && plugins.length === 0) return undefined;
	if (after !== before) {
		syncSdkVersion(cwd, after);
		tidyChangelog(cwd);
	}
	for (const { folder, version: to } of plugins) {
		const dir = join(cwd, folder);
		syncPluginVersion(dir, { from: pluginsBefore.get(folder)!.version, to });
		tidyChangelog(dir);
	}
	if (options.lock) {
		execFileSync(
			"npm",
			[
				"install",
				"--package-lock-only",
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
			],
			{
				cwd,
				stdio: "ignore",
			},
		);
	}
	return { app: after === before ? undefined : after, plugins };
}

if (import.meta.main) {
	const next = version(process.cwd(), parseArgs(process.argv.slice(2)));
	if (next === undefined) {
		console.error("Nothing to release: there are no pending changesets.");
		process.exit(3);
	}
	console.log(releaseTags(next).join("\n"));
}
