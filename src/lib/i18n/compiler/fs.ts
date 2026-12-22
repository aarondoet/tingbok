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

/**
 * The catalogue files of a directory, sorted by path; none when it does not exist. A locale's
 * messages are `<locale>.json`, files in a `<locale>/` folder (any depth, any file names), or both:
 * the compiler merges them as if they were one file.
 */
export function readCatalogues(dir: string): MessageFile[] {
	if (!existsSync(dir)) return [];
	const files: MessageFile[] = [];
	const add = (path: string, locale: string) =>
		files.push({ path, locale, text: readFileSync(path, "utf8") });
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".json")) {
			add(join(dir, entry.name), entry.name.slice(0, -".json".length));
		} else if (entry.isDirectory()) {
			for (const child of readdirSync(join(dir, entry.name), {
				recursive: true,
				withFileTypes: true,
			})) {
				if (child.isFile() && child.name.endsWith(".json"))
					add(join(child.parentPath, child.name), entry.name);
			}
		}
	}
	return files.sort((a, b) => (a.path < b.path ? -1 : 1));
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
	/**
	 * The component texts of the plugin SDK (ADR 0044). They are core messages (source 0), so the
	 * host reads them beside its own; the SDK build compiles them into its own catalogue.
	 */
	sdkMessages: "packages/plugin-sdk/messages",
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

/** The catalogue directories of core, relative to the repository root (core is source 0). */
export const CORE_MESSAGE_DIRS = [
	CORE_PATHS.messages,
	CORE_PATHS.sdkMessages,
] as const;

/** Reads core's catalogues: the host's and the SDK's component texts. */
export function readCoreSource(root: string): MessageSource {
	return {
		id: 0,
		files: CORE_MESSAGE_DIRS.flatMap((dir) =>
			readCatalogues(resolve(root, dir)),
		),
		translations: [],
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
			readCoreSource(root),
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
