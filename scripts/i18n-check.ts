/**
 * Checks the message catalogues (CI job `i18n-check`):
 * - every catalogue compiles without errors or warnings (warnings count as errors here);
 * - core, the built-in plugins and the official plugins (`plugins/`) are complete in English and German;
 * - every key referenced in code (`m.<key>` in a module that imports the generated messages, and
 *   `virtual:i18n/m/<key>`) exists.
 * Unused keys are listed but do not fail the check.
 * Usage: node scripts/i18n-check.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { compile } from "../src/lib/i18n/compiler/compile.ts";
import { plugins as configured } from "../plugins.config.ts";
import {
	CORE_PATHS,
	formatDiagnostic,
	readCoreSource,
	readSource,
} from "../src/lib/i18n/compiler/fs.ts";
import {
	loadPluginFolders,
	messageSources,
	type PluginFolder,
} from "../src/lib/plugin-runtime/build/sources.ts";
import { pluginMessagePrefix } from "../packages/plugin-sdk/src/tooling/index.ts";
import { testedPlugins } from "./official/folders.ts";

export const REQUIRED_LOCALES = ["en", "de"] as const;

const CODE = /\.(ts|js|svelte)$/;
const SKIP =
	/(^|\/)(node_modules|generated|dist|\.svelte-kit|i18n\.gen\.[a-z]+$)|\.test\.(ts|js)$|\.d\.ts$/;

function codeFiles(root: string, dirs: string[]): string[] {
	return dirs.flatMap((dir) => {
		try {
			return readdirSync(join(root, dir), {
				recursive: true,
				withFileTypes: true,
			})
				.filter((e) => e.isFile() && CODE.test(e.name))
				.map((e) => relative(root, join(e.parentPath, e.name)))
				.filter((path) => !SKIP.test(path));
		} catch {
			return [];
		}
	});
}

/** The message keys a source file references. */
export function referencedKeys(source: string): Set<string> {
	const keys = new Set<string>();
	for (const [, key] of source.matchAll(/virtual:i18n\/m\/([a-z][a-z0-9_]*)/g))
		keys.add(key!);
	if (
		/import\s*\{[^}]*\bm\b[^}]*\}\s*from\s*["'][^"']*i18n\/generated\/messages\.js["']/.test(
			source,
		)
	) {
		for (const [, key] of source.matchAll(/\bm\.([a-z][a-z0-9_]*)\b/g))
			keys.add(key!);
	}
	return keys;
}

export type CheckResult = { errors: string[]; unused: string[] };

/**
 * Whether a key must exist in every required locale: core's keys and those of the built-in plugins and
 * the `complete` ones (the official plugins) do; a third-party plugin needs one locale only.
 */
function mustBeComplete(
	key: string,
	folders: readonly PluginFolder[],
	complete: ReadonlySet<string>,
): boolean {
	const owner = folders.find((folder) =>
		key.startsWith(pluginMessagePrefix(folder.id)),
	);
	return (
		owner === undefined ||
		owner.id.startsWith("builtin:") ||
		complete.has(owner.dir)
	);
}

export function checkCatalogues(
	root: string,
	codeDirs: string[] = ["src", "packages"],
	pluginEntries: readonly string[] = [],
	/** Further plugins, by folder, that must be complete in every required locale. */
	completeEntries: readonly string[] = [],
): CheckResult {
	const folders = loadPluginFolders(root, [
		...pluginEntries,
		...completeEntries,
	]);
	const complete = new Set(
		completeEntries.map((entry) => resolve(root, entry)),
	);
	const result = compile(
		[
			readCoreSource(root),
			...messageSources(folders, {}).map((dirs) => readSource(root, dirs)),
		],
		CORE_PATHS,
	);
	const errors = result.diagnostics.map((d) => formatDiagnostic(d, root));
	for (const [key, locales] of result.locales) {
		if (!mustBeComplete(key, folders, complete)) continue;
		const missing = REQUIRED_LOCALES.filter((locale) => !locales.has(locale));
		if (missing.length > 0)
			errors.push(`error: ${key} is missing in ${missing.join(", ")}`);
	}
	const used = new Set<string>();
	for (const path of codeFiles(root, codeDirs)) {
		for (const key of referencedKeys(readFileSync(join(root, path), "utf8"))) {
			used.add(key);
			if (!result.locales.has(key)) {
				errors.push(
					`error: ${path} uses the message ${key}, which does not exist`,
				);
			}
		}
	}
	const unused = [...result.locales.keys()].filter((key) => !used.has(key));
	return { errors, unused };
}

if (import.meta.main) {
	const { errors, unused } = checkCatalogues(
		process.cwd(),
		undefined,
		configured,
		testedPlugins(process.cwd()),
	);
	for (const key of unused) console.log(`note: the message ${key} is not used`);
	for (const error of errors) console.error(error);
	if (errors.length > 0) process.exit(1);
	console.log("i18n:check: the message catalogues are complete and valid.");
}
