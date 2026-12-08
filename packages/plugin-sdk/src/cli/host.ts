/*
 * Recognising a host checkout and the files a plugin folder must never hold (SPEC §8.12). Node only.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** The file that marks a host checkout: every checkout has it, and a plugin folder never does. */
export const HOST_MARKER = "plugins.config.ts";

/** Host files and folders that a plugin folder must not hold (git-ignored in the host). */
const HOST_ENTRY =
	/^(plugins\.local\.ts|plugins\.config\.ts|\.env.*|\.dev|build)$/;

/** The host checkout that holds `dir`, the folder itself or one of its ancestors; `undefined` outside one. */
export function hostOf(dir: string): string | undefined {
	let current = resolve(dir);
	for (;;) {
		if (existsSync(join(current, HOST_MARKER))) return current;
		const parent = dirname(current);
		if (parent === current) return undefined;
		current = parent;
	}
}

/** The host files and folders that are present directly in the plugin folder `dir`, sorted. */
export function hostFilesIn(dir: string): string[] {
	return readdirSync(dir)
		.filter((name) => HOST_ENTRY.test(name))
		.sort();
}

/** The `file:` dependencies of a plugin's package.json, as `name: spec` lines. */
export function fileDependencies(dir: string): string[] {
	const manifest = JSON.parse(
		readFileSync(join(dir, "package.json"), "utf8"),
	) as Record<string, unknown>;
	const found: string[] = [];
	for (const field of [
		"dependencies",
		"devDependencies",
		"peerDependencies",
		"optionalDependencies",
	]) {
		const deps = manifest[field];
		if (typeof deps !== "object" || deps === null) continue;
		for (const [name, spec] of Object.entries(deps)) {
			if (typeof spec === "string" && spec.startsWith("file:")) {
				found.push(`${name}: ${spec}`);
			}
		}
	}
	return found;
}
