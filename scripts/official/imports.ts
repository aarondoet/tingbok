/*
 * What the shipped code of an official plugin may import: files of its own folder, the public entries of the
 * plugin SDK, Node's modules and the packages its package.json declares. Its tests may also use the
 * repository's test helpers. An import of the host's code would work here and fail for everyone else.
 */
import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { isTestFile, readPluginPackageJson } from "./folders.ts";

const SDK = "@tingbok/plugin-sdk";
/** SDK entries for tests and for the host itself; code that ships never needs them. */
const SDK_NOT_SHIPPED = ["testing", "tooling", "runtime"];
const CODE = /\.(ts|js|svelte)$/;
const NOT_SOURCE = /(^|\/)(node_modules|dist|coverage|drizzle)\/|\.d\.ts$/;

/** The module specifiers a source imports, exports from or loads with `import()`. */
export function importsOf(path: string, text: string): string[] {
	const sources = path.endsWith(".svelte")
		? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(
				(match) => match[1]!,
			)
		: [text];
	return sources.flatMap((source) =>
		ts
			.preProcessFile(source, true, true)
			.importedFiles.map((file) => file.fileName),
	);
}

/** The package an import names: `@scope/name/entry` is `@scope/name`. */
function packageOf(specifier: string): string {
	return specifier
		.split("/")
		.slice(0, specifier.startsWith("@") ? 2 : 1)
		.join("/");
}

/** Why a plugin's file may not import `specifier`, or undefined when it may. */
export function importProblem(
	{ dir, helpers }: { dir: string; helpers: string },
	{ file, specifier }: { file: string; specifier: string },
	declared: ReadonlySet<string>,
): string | undefined {
	const test = isTestFile(file);
	if (specifier.startsWith(".")) {
		const target = resolve(dir, dirname(file), specifier);
		if (target.startsWith(dir + sep)) return undefined;
		if (test && target.startsWith(helpers + sep)) return undefined;
		return "is outside the plugin's folder";
	}
	if (isBuiltin(specifier)) return undefined;
	if (specifier === SDK) return undefined;
	if (specifier.startsWith(`${SDK}/`)) {
		const entry = specifier.slice(SDK.length + 1).split("/")[0]!;
		return !test && SDK_NOT_SHIPPED.includes(entry)
			? "is an SDK entry for tests and the host"
			: undefined;
	}
	if (/^(#|\$|virtual:)/.test(specifier)) return "belongs to the host";
	// The repository's test tools are its own development dependencies.
	if (test || declared.has(packageOf(specifier))) return undefined;
	return "is not declared in the plugin's package.json";
}

/** Every import of a plugin folder that it may not have, one line each. */
export function importProblems(root: string, folder: string): string[] {
	const dir = resolve(root, folder);
	const { devDependencies, peerDependencies } = readPluginPackageJson(dir);
	const declared = new Set([
		...Object.keys(devDependencies ?? {}),
		...Object.keys(peerDependencies ?? {}),
	]);
	const at = { dir, helpers: resolve(root, "tests") };
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && CODE.test(entry.name))
		.map((entry) => relative(dir, join(entry.parentPath, entry.name)))
		.filter((file) => !NOT_SOURCE.test(file) && !/i18n\.gen\./.test(file))
		.sort()
		.flatMap((file) =>
			importsOf(file, readFileSync(join(dir, file), "utf8")).flatMap(
				(specifier) => {
					const problem = importProblem(at, { file, specifier }, declared);
					return problem ? [`${file}: "${specifier}" ${problem}`] : [];
				},
			),
		);
}
