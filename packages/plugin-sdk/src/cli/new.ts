/*
 * `tingbok-plugin new <namespace>:<name>`: writes the plugin template into a new folder `<name>`
 * outside any host checkout. Node only.
 */
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isPluginId } from "../plugin/id.ts";
import { hostOf } from "./host.ts";

/** The template's placeholder dependency and version, rewritten by `new` (the template is a valid plugin as shipped). */
const TEMPLATE_URL =
	/https:\/\/github\.com\/aarondoet\/tingbok\/releases\/download\/v[^/"]+\/plugin-sdk-[^"]+\.tgz/g;
const TEMPLATE_API_VERSION = /(apiVersion: ")\^[^"]*"/g;

/** The GitHub release tarball of the SDK for an app version, the URL a plugin depends on (SPEC §8.12). */
export function sdkTarballUrl(app: string, sdk: string): string {
	return `https://github.com/aarondoet/tingbok/releases/download/v${app}/plugin-sdk-${sdk}.tgz`;
}

/**
 * Writes the template from `templateDir` into `<cwd>/<name>` for the plugin id `id`. The app and the
 * SDK are one version (the release keeps them in lockstep), so `version` is both. Returns the folder.
 * Refuses an invalid id, the reserved `builtin` namespace, a folder inside a host checkout and a
 * folder that already holds files.
 */
export function newPlugin({
	id,
	cwd,
	templateDir,
	version,
}: {
	id: string;
	cwd: string;
	templateDir: string;
	version: string;
}): string {
	if (!isPluginId(id)) {
		throw new Error(`"${id}" is not a plugin id (expected <namespace>:<name>)`);
	}
	const [namespace, name] = id.split(":") as [string, string];
	if (namespace === "builtin") {
		throw new Error("the namespace builtin is reserved for this repository");
	}
	const folder = resolve(cwd, name);
	const host = hostOf(folder);
	if (host !== undefined) {
		throw new Error(
			`${folder} is inside the host checkout ${host}; create the plugin outside any host`,
		);
	}
	if (existsSync(folder) && readdirSync(folder).length > 0) {
		throw new Error(`${folder} already exists and is not empty`);
	}
	mkdirSync(folder, { recursive: true });
	cpSync(templateDir, folder, { recursive: true });
	const url = sdkTarballUrl(version, version);
	// The path in the README names the folder, the package name the whole id: the path goes first.
	const replacements: [RegExp | string, string][] = [
		["example:plugin", id],
		["../example-plugin", `../${name}`],
		["x/example/plugin", `x/${namespace}/${name}`],
		["example-plugin", `${namespace}-${name}`],
		[TEMPLATE_URL, url],
		[TEMPLATE_API_VERSION, `$1^${version}"`],
	];
	for (const file of readdirSync(folder, { recursive: true }) as string[]) {
		const path = join(folder, file);
		if (!statSync(path).isFile()) continue;
		const text = readFileSync(path, "utf8");
		let next = text;
		for (const [pattern, value] of replacements) {
			next = next.replaceAll(pattern, value);
		}
		if (next !== text) writeFileSync(path, next);
	}
	// npm drops `.gitignore` from a package, so the template ships it as `gitignore`.
	renameSync(join(folder, "gitignore"), join(folder, ".gitignore"));
	return folder;
}
