/**
 * The checks of the bundle budget, for `size-limit` (`.size-limit.js`): one for each page of the built app,
 * with everything the browser loads before the page is interactive. That is the JavaScript that SvelteKit
 * imports for the page and the message texts of the locale with the larger files.
 *
 * - A page may not exceed `PAGE_LIMIT`. The protocol page with the editors has no limit, but the editors
 *   themselves must not be part of what it loads first.
 * - The plugins' components load on demand and have no limit: each is listed with what it adds to a page.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

/** The budget of a page (gzip, 1 kB = 1000 bytes). */
export const PAGE_LIMIT = "150 kB";

/** The pages that bring an editor of their own after the first load. */
export const EDITOR_ROUTES: readonly string[] = ["/(app)/protocols/[slug]"];

/** The editors: loaded on demand, on every page. */
export const EDITOR_MODULE = "src/lib/protocols/ProtocolEditors.svelte";

/** A plugin's component, as Vite names its source. */
const PLUGIN_COMPONENT = /^(?:src\/plugins\/builtin|plugins)\/(.+)\.svelte$/;

/** A check of `size-limit`. */
export interface Check {
	name: string;
	path: string[];
	gzip: true;
	limit?: string;
}

/** What the checks are made from. All files are relative to the client output. */
export interface ClientBuild {
	/** The files every page loads. */
	readonly entry: readonly string[];
	/** The files of each page or layout, by its number. */
	readonly nodes: readonly (readonly string[])[];
	readonly routes: readonly {
		readonly id: string;
		readonly page: {
			readonly layouts: readonly (number | undefined)[];
			readonly leaf: number;
		} | null;
	}[];
	/** Vite's manifest of the client build. */
	readonly chunks: Readonly<
		Record<string, { readonly file: string; readonly imports?: string[] }>
	>;
	/** The message files of each JavaScript file, by locale. */
	readonly texts: Readonly<
		Record<string, { readonly files: Readonly<Record<string, string>> }>
	>;
}

/** The checks for a build. `sizeOf` gives a file's compressed size, to find the larger locale. */
export function budgetChecks(
	build: ClientBuild,
	sizeOf: (file: string) => number,
): Check[] {
	const isScript = (file: string) => file.endsWith(".js");

	/** The message files of the locale that is larger for these files. */
	const textsOf = (files: readonly string[]): string[] => {
		const byLocale = new Map<string, Set<string>>();
		for (const file of files) {
			for (const [locale, text] of Object.entries(
				build.texts[file]?.files ?? {},
			)) {
				byLocale.set(locale, (byLocale.get(locale) ?? new Set()).add(text));
			}
		}
		const total = (texts: Set<string>) =>
			[...texts].reduce((sum, text) => sum + sizeOf(text), 0);
		const [largest] = [...byLocale.values()].toSorted(
			(a, b) => total(b) - total(a),
		);
		return [...(largest ?? [])];
	};

	/** A chunk and everything it imports statically. */
	const chunkFiles = (key: string, seen = new Set<string>()): Set<string> => {
		const chunk = build.chunks[key];
		if (chunk === undefined)
			throw new Error(`The client build has no chunk for ${key}`);
		if (seen.has(chunk.file)) return seen;
		seen.add(chunk.file);
		for (const imported of chunk.imports ?? []) chunkFiles(imported, seen);
		return seen;
	};

	const first = (nodes: readonly (number | undefined)[]) => [
		...new Set([
			...build.entry,
			...nodes.flatMap((node) =>
				node === undefined ? [] : build.nodes[node]!,
			),
		]),
	];

	const editors = build.chunks[EDITOR_MODULE]?.file;
	if (editors === undefined) {
		throw new Error(`${EDITOR_MODULE} is no longer a chunk of its own`);
	}

	const pages = build.routes.flatMap(({ id, page }): Check[] => {
		if (page === null || id.includes("(test)")) return [];
		const files = first([...page.layouts, page.leaf]).filter(isScript);
		if (files.includes(editors)) {
			throw new Error(`${id} loads the editors before it is interactive`);
		}
		return [
			{
				name: id.replaceAll(/\/\([^)]+\)/g, "") || "/",
				path: [...files, ...textsOf(files)],
				gzip: true,
				...(EDITOR_ROUTES.includes(id) ? {} : { limit: PAGE_LIMIT }),
			},
		];
	});
	if (pages.length === 0) throw new Error("The build has no pages");

	// What every page has: the root layout.
	const common = new Set(first([0]));
	const components = Object.keys(build.chunks).flatMap((key): Check[] => {
		const name = PLUGIN_COMPONENT.exec(key)?.[1];
		if (name === undefined) return [];
		const files = [...chunkFiles(key)].filter(
			(file) => isScript(file) && !common.has(file),
		);
		return [
			{
				name: `on demand: ${name}`,
				path: [...files, ...textsOf(files)],
				gzip: true,
			},
		];
	});
	return [...pages, ...components].toSorted((a, b) =>
		a.name < b.name ? -1 : 1,
	);
}

/** Reads SvelteKit's output (`.svelte-kit/output`). */
export async function readClientBuild(output: string): Promise<ClientBuild> {
	const server = join(output, "server");
	const json = (path: string) =>
		JSON.parse(readFileSync(join(output, path), "utf8")) as unknown;
	const { manifest } = (await import(
		pathToFileURL(resolve(server, "manifest-full.js")).href
	)) as {
		manifest: {
			client: { imports: string[] };
			routes: ClientBuild["routes"];
		};
	};
	const nodes: string[][] = [];
	// Read as text: importing a node would start the page's server code.
	for (const name of readdirSync(join(server, "nodes"))) {
		const number = /^(\d+)\.js$/.exec(name)?.[1];
		if (number === undefined) continue;
		const imports = /^export const imports = (\[.*\]);$/m.exec(
			readFileSync(join(server, "nodes", name), "utf8"),
		)?.[1];
		if (imports === undefined)
			throw new Error(`nodes/${name} does not list its imports`);
		nodes[Number(number)] = JSON.parse(imports) as string[];
	}
	return {
		entry: manifest.client.imports,
		nodes,
		routes: manifest.routes,
		chunks: json("client/.vite/manifest.json") as ClientBuild["chunks"],
		texts: json("server/i18n-sidecars.json") as ClientBuild["texts"],
	};
}

/** The checks for a build on disk, with paths as `size-limit` reads them. */
export async function readChecks(output: string): Promise<Check[]> {
	const client = join(output, "client");
	const sizes = new Map<string, number>();
	const sizeOf = (file: string) => {
		const known = sizes.get(file);
		if (known !== undefined) return known;
		const size = gzipSync(readFileSync(join(client, file)), {
			level: 9,
		}).length;
		sizes.set(file, size);
		return size;
	};
	return budgetChecks(await readClientBuild(output), sizeOf).map((check) => ({
		...check,
		path: check.path.map((file) => join(client, file)),
	}));
}
