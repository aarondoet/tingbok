/**
 * Writes the public types of the built-in plugins into `dist/builtin/`, so that a plugin outside this repository gets
 * `ctx.plugins.get("builtin:todos")`, the hook points and the slots typed by importing
 * `@tingbok/plugin-sdk/builtin/todos`. In the workspace that entry points at the plugin's own `types.ts`, which the
 * package cannot contain.
 *
 * A plugin's public types may depend on small files next to them, but not on its server, its tables or another library
 * than the SDK, its Svelte and its Valibot: whoever installs the SDK must have everything the declarations name.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const REPOSITORY = fileURLToPath(new URL("../../..", import.meta.url));

/** What the declarations may import besides each other. */
const ALLOWED = /^(@tingbok\/plugin-sdk(\/[a-z/-]+)?|svelte|valibot)$/;

/** The modules a declaration file imports, also inside `import("…")`. */
export function importsOf(declaration: string): string[] {
	return ts
		.preProcessFile(declaration, true, true)
		.importedFiles.map(({ fileName }) => fileName);
}

/** The declarations of each plugin's `types.ts` and of what it needs, by their path below `builtinDir`. */
export function builtinDeclarations(
	names: readonly string[],
	builtinDir: string,
	options: ts.CompilerOptions,
): Map<string, string> {
	const program = ts.createProgram(
		names.map((name) => join(builtinDir, name, "types.ts")),
		{
			...options,
			noEmit: false,
			declaration: true,
			emitDeclarationOnly: true,
			composite: false,
			incremental: false,
			sourceMap: false,
			outDir: "/declarations",
		},
	);
	const files = new Map<string, string>();
	const open = names.map((name) => join(builtinDir, name, "types.ts"));
	for (const path of open) {
		const key = relative(builtinDir, path);
		if (files.has(key)) continue;
		const source = program.getSourceFile(path);
		if (source === undefined || key.startsWith("..")) {
			throw new Error(`The public types of a built-in plugin need ${key}`);
		}
		let text = "";
		program.emit(source, (_name, content) => (text = content), undefined, true);
		files.set(key, text);
		for (const specifier of importsOf(text)) {
			if (specifier.startsWith(".")) open.push(join(dirname(path), specifier));
			else if (!ALLOWED.test(specifier)) {
				throw new Error(`${key} is public and needs ${specifier}`);
			}
		}
	}
	return files;
}

/** The names of the entries `@tingbok/plugin-sdk/builtin/<name>`. */
export const builtinEntries = (packageDir: string): string[] =>
	readdirSync(join(packageDir, "src/builtin")).map((file) =>
		file.replace(/\.ts$/, ""),
	);

/** Replaces what `svelte-package` made of the workspace entries; returns the files written. */
export function writeBuiltinTypes(
	packageDir: string,
	repository: string,
): string[] {
	const { config } = ts.readConfigFile(
		join(repository, "tsconfig.json"),
		ts.sys.readFile,
	) as { config: object };
	const { options } = ts.parseJsonConfigFileContent(config, ts.sys, repository);
	const names = builtinEntries(packageDir);
	const target = join(packageDir, "dist/builtin");
	const files = builtinDeclarations(
		names,
		join(repository, "src/plugins/builtin"),
		options,
	);
	rmSync(target, { recursive: true, force: true });
	for (const [key, text] of files) {
		const path = join(target, key.replace(/\.ts$/, ".d.ts"));
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	}
	for (const name of names) {
		writeFileSync(
			join(target, `${name}.d.ts`),
			`export type * from "./${name}/types.js";\n`,
		);
		// There is nothing to run, but an import that is not marked as a type import must resolve.
		writeFileSync(join(target, `${name}.js`), "export {};\n");
	}
	return [...files.keys()];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const written = writeBuiltinTypes(PACKAGE_DIR, REPOSITORY);
	console.log(`build-builtin-types: ${written.length} declaration(s) written`);
}
