/*
 * `tingbok-plugin check [dir] [--host <path>]`: the plugin-folder rules of SPEC §8.12 and §8.13 that
 * need no evaluation of the plugin. Node only.
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { isValidVersion } from "../plugin/version.ts";
import { ownMessageKeys, readPluginPackage } from "../tooling/index.ts";
import { fileDependencies, HOST_MARKER, hostFilesIn } from "./host.ts";

/** Every problem of the plugin folder `dir`, one line each; none when the folder is sound. */
export function checkPluginFolder(dir: string): string[] {
	const problems = hostFilesIn(dir).map(
		(name) => `${name} is a host file and must not be in a plugin folder`,
	);
	try {
		readPluginPackage(dir);
	} catch (error) {
		problems.push((error as Error).message);
	}
	try {
		for (const spec of fileDependencies(dir)) {
			problems.push(
				`${spec}: a file: dependency points into a host checkout; depend on the release tarball`,
			);
		}
	} catch (error) {
		problems.push((error as Error).message);
	}
	try {
		ownMessageKeys(dir);
	} catch (error) {
		problems.push((error as Error).message);
	}
	return problems;
}

/** The SDK version a host checkout ships, read from its SDK package; throws when `host` is not a host. */
export function hostSdkVersion(host: string): string {
	if (!existsSync(join(host, HOST_MARKER))) {
		throw new Error(`${host} is not a host checkout (no ${HOST_MARKER})`);
	}
	const manifest = JSON.parse(
		readFileSync(join(host, "packages/plugin-sdk/package.json"), "utf8"),
	) as { version?: unknown };
	if (!isValidVersion(manifest.version)) {
		throw new Error(`${host}: the SDK version is not a SemVer version`);
	}
	return manifest.version;
}

/** The lines of a host's plugin checks for one plugin folder, and whether they pass. */
export type HostVerdict = { ok: boolean; lines: string[] };

/** Runs the host's `plugin-versions` check on the plugin folder `dir` (the host has the message compiler). */
export function runHostChecks(
	host: string,
	dir: string,
	run: typeof spawnSync = spawnSync,
): HostVerdict {
	const result = run(
		process.execPath,
		[join(host, "scripts/plugin-versions.ts"), "--plugin", dir],
		{ cwd: host, encoding: "utf8", env: process.env },
	);
	const lines = [result.stdout, result.stderr]
		.join("")
		.split("\n")
		.filter((line) => line !== "");
	if (result.error) lines.push(result.error.message);
	return { ok: result.status === 0 && !result.error, lines };
}
