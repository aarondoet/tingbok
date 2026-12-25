/*
 * The official plugins (`plugins/`) in development and CI. They are not part of the default build, so
 * their checks do not come with it. The fixture `tests/fixtures/official-plugins/sample` takes every step too.
 *
 * Usage: node scripts/official-plugins.ts <command>
 *   check    the rules of an official plugin, its API snapshot, and whether the pending changesets raise its
 *            version far enough since its last release
 *   api      writes the API snapshots
 *   install  builds the app into build/ with the plugins, through the image builder
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import semver from "semver";
import {
	newestTagUnder,
	parseLsRemote,
} from "../src/lib/plugin-runtime/sources.ts";
import { officialProblems } from "./official/check.ts";
import { pendingBumps } from "./official/changesets.ts";
import { officialPackage, testedPlugins } from "./official/folders.ts";
import { installOfficialPlugins } from "./official/install.ts";
import { type PluginCheck, runPluginChecks } from "./plugin-versions.ts";

/** Checks (or with `write`, writes) the API snapshots of the plugin folders of the repository at `root`. */
export function checkApis(
	root: string,
	folders: readonly string[],
	write: boolean,
): Promise<PluginCheck[]> {
	const refs = parseLsRemote(
		execFileSync("git", ["show-ref", "--head", "--dereference"], {
			cwd: root,
			encoding: "utf8",
		}),
	);
	const bumps = pendingBumps(root);
	const { version: sdkVersion } = JSON.parse(
		readFileSync(join(root, "packages/plugin-sdk/package.json"), "utf8"),
	) as { version: string };
	return runPluginChecks({
		root,
		entries: folders.map((folder) => resolve(root, folder)),
		base: undefined,
		write,
		external: { sdkVersion },
		release: ({ dir }) => {
			const folder = relative(root, dir);
			return {
				// Only the plugin's own tags: the repository's `vX.Y.Z` are releases of the app.
				tag: newestTagUnder(refs, `${folder}/`)?.tag,
				// What the next release makes of it: Changesets raises the version by the highest pending bump.
				next: (version) => {
					const bump = bumps.get(officialPackage(folder));
					return bump ? semver.inc(version, bump)! : version;
				},
			};
		},
	});
}

async function checkAll(root: string, write: boolean): Promise<boolean> {
	const folders = testedPlugins(root);
	const problems = write
		? []
		: folders.flatMap((folder) =>
				officialProblems(root, folder).map((line) => `${folder}: ${line}`),
			);
	for (const problem of problems) console.error(`official:check: ${problem}`);
	if (problems.length > 0) return false;
	try {
		const results = await checkApis(root, folders, write);
		for (const { ok, messages } of results) {
			for (const message of messages) {
				(ok ? console.log : console.error)(
					`official:${write ? "api" : "check"}: ${ok ? "ok" : "FAIL"} ${message}`,
				);
			}
		}
		return results.every(({ ok }) => ok);
	} finally {
		// The check compiled the plugins' messages into the app's catalogue: bring back the app's own.
		execFileSync(process.execPath, [join(root, "scripts/i18n-gen.ts")], {
			cwd: root,
			stdio: ["ignore", "ignore", "inherit"],
		});
	}
}

if (import.meta.main) {
	const root = resolve(import.meta.dirname, "..");
	const [command] = process.argv.slice(2);
	try {
		if (command === "check" || command === "api") {
			if (!(await checkAll(root, command === "api"))) process.exitCode = 1;
		} else if (command === "install") {
			installOfficialPlugins(root);
		} else {
			console.error("Usage: official-plugins.ts check|api|install");
			process.exitCode = 2;
		}
	} catch (error) {
		console.error(`official-plugins: ${(error as Error).message}`);
		process.exitCode = 1;
	}
}
