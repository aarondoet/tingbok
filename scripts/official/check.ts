/*
 * The rules of an official plugin that go beyond those of any plugin (`tingbok-plugin check`): the names, one
 * version everywhere, a lockfile of its own, dependencies that stay out of the runtime image, and imports of
 * the public SDK only.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkPluginFolder } from "../../packages/plugin-sdk/src/cli/check.ts";
import { readPluginPackage } from "../../packages/plugin-sdk/src/tooling/package.ts";
import { extractSection } from "../release/notes.ts";
import {
	manifestVersion,
	officialId,
	officialPackage,
	readPluginPackageJson,
	type PluginPackageJson,
} from "./folders.ts";
import { importProblems } from "./imports.ts";

const SDK = "@tingbok/plugin-sdk";

/** The version of a plugin that has not been released. Its first changeset makes it 0.1.0. */
export const UNRELEASED = "0.0.0";

type Lockfile = {
	version?: string;
	packages?: Record<string, PluginPackageJson>;
};

/** The packages the plugin SDK takes from the host: a second copy in the bundle would break them. */
function hostPackages(root: string): Set<string> {
	const sdk = readPluginPackageJson(join(root, "packages/plugin-sdk"));
	return new Set([SDK, ...Object.keys(sdk.peerDependencies ?? {})]);
}

function dependencyProblems(
	pkg: PluginPackageJson,
	host: ReadonlySet<string>,
): string[] {
	const problems: string[] = [];
	for (const field of ["dependencies", "optionalDependencies"] as const) {
		for (const name of Object.keys(pkg[field] ?? {})) {
			problems.push(
				`package.json: ${name} is in ${field}; the build bundles it, so it belongs in devDependencies`,
			);
		}
	}
	for (const name of Object.keys(pkg.devDependencies ?? {})) {
		if (host.has(name))
			problems.push(
				`package.json: ${name} comes from the host; declare it as an optional peer dependency`,
			);
	}
	for (const name of Object.keys(pkg.peerDependencies ?? {})) {
		if (pkg.peerDependenciesMeta?.[name]?.optional !== true)
			problems.push(
				`package.json: the peer dependency ${name} must be optional, or npm installs a second copy`,
			);
	}
	if (pkg.peerDependencies?.[SDK] === undefined)
		problems.push(`package.json: ${SDK} is not a peer dependency`);
	return problems;
}

function lockfileProblems(dir: string, pkg: PluginPackageJson): string[] {
	const file = join(dir, "package-lock.json");
	const command = "npm install --package-lock-only --workspaces=false";
	if (!existsSync(file))
		return [`package-lock.json is missing: run ${command} in the folder`];
	const lock = JSON.parse(readFileSync(file, "utf8")) as Lockfile;
	const own = lock.packages?.[""];
	const same =
		lock.version === pkg.version &&
		own?.version === pkg.version &&
		isDeepStrictEqual(own?.devDependencies ?? {}, pkg.devDependencies ?? {});
	return same
		? []
		: [
				`package-lock.json does not match package.json: run ${command} in the folder`,
			];
}

/** A released version always has its section in the changelog; only the release step writes both. */
function versionProblems(dir: string, pkg: PluginPackageJson): string[] {
	const { manifest } = readPluginPackage(dir);
	const declared = manifestVersion(readFileSync(manifest, "utf8"));
	const problems: string[] = [];
	if (declared === undefined)
		problems.push(
			'the manifest needs exactly one line `version: "X.Y.Z",`, which the release step rewrites',
		);
	else if (declared !== pkg.version)
		problems.push(
			`the manifest's version ${declared} differs from package.json's ${pkg.version}`,
		);
	if (pkg.version === undefined || pkg.version === UNRELEASED) return problems;
	const changelog = join(dir, "CHANGELOG.md");
	const section = existsSync(changelog)
		? extractSection(readFileSync(changelog, "utf8"), pkg.version)
		: undefined;
	if (section === undefined)
		problems.push(
			`version ${pkg.version} has no section in CHANGELOG.md: add a changeset instead of changing the version`,
		);
	return problems;
}

/** Every problem of an official plugin's folder (relative to `root`), one line each. */
export function officialProblems(root: string, folder: string): string[] {
	const dir = resolve(root, folder);
	const problems = checkPluginFolder(dir);
	// Without a readable package.json and manifest there is nothing more to say.
	if (problems.length > 0) return problems;
	const pkg = readPluginPackageJson(dir);
	const { id } = readPluginPackage(dir);
	if (id !== officialId(folder))
		problems.push(
			`its id is ${id}, but the folder ${basename(folder)} stands for ${officialId(folder)}`,
		);
	if (pkg.name !== officialPackage(folder))
		problems.push(
			`package.json: its name is ${pkg.name}, not ${officialPackage(folder)}`,
		);
	if (pkg.private !== true)
		problems.push('package.json: "private": true is missing');
	return [
		...problems,
		...dependencyProblems(pkg, hostPackages(root)),
		...lockfileProblems(dir, pkg),
		...versionProblems(dir, pkg),
		...importProblems(root, folder),
	];
}
