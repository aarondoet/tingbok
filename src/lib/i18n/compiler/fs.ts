/** Reads message catalogues from disk and writes generated files. */
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
	compile,
	type CompileResult,
	type MessageFile,
	type MessageSource,
} from "./compile.ts";

/** The `<locale>.json` files of a catalogue directory, sorted; none when it does not exist. */
export function readCatalogues(dir: string): MessageFile[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.endsWith(".json"))
		.sort()
		.map((name) => {
			const path = join(dir, name);
			return {
				path,
				locale: name.slice(0, -".json".length),
				text: readFileSync(path, "utf8"),
			};
		});
}

function listFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/**
 * Writes the files whose content changed (so watchers only see real changes) and removes files
 * that are no longer generated.
 */
export function writeGenerated(
	outDir: string,
	files: ReadonlyMap<string, string>,
): { written: string[]; removed: string[] } {
	const written: string[] = [];
	for (const [path, content] of files) {
		const target = join(outDir, path);
		if (existsSync(target) && readFileSync(target, "utf8") === content)
			continue;
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, content);
		written.push(path);
	}
	const removed = listFiles(outDir).filter((path) => !files.has(path));
	for (const path of removed) rmSync(join(outDir, path));
	return { written: written.sort(), removed: removed.sort() };
}

/** Where core's catalogues are and where their generated modules go. */
export const CORE_PATHS = {
	messages: "messages",
	out: "src/lib/i18n/generated",
	runtimeImport: "../../runtime.ts",
	localesImport: "../locales.ts",
} as const;

/** A source's catalogue directories, relative to the repository root. */
export type SourceDirs = {
	id: number;
	/** Prefix of the keys in `messages` (plugins: `plugin_<ns>_<name>_`). */
	prefix?: string;
	messages?: string;
	translations?: string;
};

/** Reads the catalogues of one source; a missing directory has none. */
export function readSource(root: string, dirs: SourceDirs): MessageSource {
	return {
		id: dirs.id,
		prefix: dirs.prefix,
		files: dirs.messages ? readCatalogues(resolve(root, dirs.messages)) : [],
		translations: dirs.translations
			? readCatalogues(resolve(root, dirs.translations))
			: [],
	};
}

/**
 * Compiles core's catalogues and the given further sources (plugins, test fixtures) into
 * `src/lib/i18n/generated` (`npm run i18n:gen`).
 */
export function generateCore(
	root: string,
	{
		extraSources = [],
	}: {
		/** Sources after core, with their catalogue directories. */
		extraSources?: readonly SourceDirs[];
	} = {},
): CompileResult & { written: string[]; removed: string[] } {
	const result = compile(
		[
			readSource(root, { id: 0, messages: CORE_PATHS.messages }),
			...extraSources.map((dirs) => readSource(root, dirs)),
		],
		CORE_PATHS,
	);
	if (result.diagnostics.some((d) => d.level === "error")) {
		return { ...result, written: [], removed: [] };
	}
	return {
		...result,
		...writeGenerated(join(root, CORE_PATHS.out), result.files),
	};
}

/** A diagnostic as one readable line: `file:line key: message`. */
export function formatDiagnostic(
	d: CompileResult["diagnostics"][number],
	root: string,
): string {
	const where = `${relative(root, d.file)}${d.line === undefined ? "" : `:${d.line}`}`;
	return `${d.level}: ${where}${d.key === undefined ? "" : ` ${d.key}`}: ${d.message}`;
}
