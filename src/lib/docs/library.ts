/*
 * The documentation of an instance: core's pages and those of the plugins that run, in every language they
 * have. For each page the reader gets the first language of their locale chain that the page is written in.
 *
 * Pages are rendered when they are first asked for and kept for the library's lifetime; the library is built
 * again when the plugins that run change (`server/docs/index.ts`).
 *
 * Pure.
 */
import { chain } from "#lib/i18n/locales.ts";
import { type DocAnchor, renderDoc, type RenderedDoc } from "./render.ts";
import type { DocsSearchEntry } from "./search.ts";
import {
	type Audience,
	type DocHeading,
	type DocSource,
	GENERATED,
	headingAt,
	headingsOf,
	pageLink,
	parseDoc,
	readDoc,
	sharedAnchors,
} from "./source.ts";

/** A Markdown file of the documentation. */
export interface DocFile {
	/** The plugin the page belongs to; core when absent. */
	readonly plugin?: string;
	readonly locale: string;
	/** The file's name without `.md`, the same in every language. */
	readonly page: string;
	readonly text: string;
}

/** A page as the navigation and the overview list it. */
export interface DocsEntry {
	readonly href: string;
	readonly title: string;
	readonly audience: Audience;
}

/** The pages of one part of the documentation. */
export interface DocsGroup {
	readonly id: Audience | "plugins";
	readonly pages: readonly DocsEntry[];
}

/** A page as its route shows it. */
export interface DocsPage extends DocsEntry {
	/** The language the page is written in, which may not be the reader's. */
	readonly locale: string;
	readonly nodes: RenderedDoc["nodes"];
	readonly headings: readonly DocAnchor[];
}

export interface DocsLibrary {
	groups(locale: string): DocsGroup[];
	/** The page at an address (`/docs/webhooks`), or undefined. */
	page(href: string, locale: string): DocsPage | undefined;
	searchIndex(locale: string): DocsSearchEntry[];
}

export interface LibraryOptions {
	readonly files: readonly DocFile[];
	/** The Markdown of a generated part (`<!-- generated:<part> -->`) in a language. */
	readonly generated?: (part: string, locale: string) => string;
}

/** Where the repository's files are shown, for links from a page to a file that is not a page. */
const REPOSITORY = "https://github.com/aarondoet/tingbok/blob/master/docs/en/";

/** The address of a plugin's guide (its main page): `/docs/plugins/<namespace>/<name>`. */
export const pluginDocsHref = (plugin: string): string =>
	`/docs/plugins/${plugin.replace(":", "/")}`;

/** One version of a page, with its generated parts in place. */
interface Version {
	readonly source: DocSource;
	/** Read when first needed: parsing every page at once would hold up the first request. */
	readonly headings: () => readonly DocHeading[];
}

/** Computes a value once, when it is first asked for. */
function lazy<T>(compute: () => T): () => T {
	let result: { value: T } | undefined;
	return () => (result ??= { value: compute() }).value;
}

/** A page in all its languages. */
interface Entry {
	readonly plugin?: string;
	readonly page: string;
	readonly href: string;
	readonly versions: ReadonlyMap<string, Version>;
}

const keyOf = (plugin: string | undefined, page: string) =>
	`${plugin ?? ""}/${page}`;

/** The version of a page a reader of `locale` gets, with its language. */
function pick(entry: Entry, locale: string): [string, Version] {
	const found = chain(locale, entry.versions.keys()).find((candidate) =>
		entry.versions.has(candidate),
	)!;
	return [found, entry.versions.get(found)!];
}

/** The version whose anchors the page uses in every language. */
const referenceOf = (entry: Entry): Version => pick(entry, "en")[1];

/** The name of a plugin's main page: the one named like the plugin, otherwise its first page. */
function mainPage(
	plugin: string,
	pages: ReadonlyMap<string, ReadonlyMap<string, Version>>,
): string {
	const name = plugin.slice(plugin.indexOf(":") + 1);
	if (pages.has(name)) return name;
	const order = (versions: ReadonlyMap<string, Version>) =>
		Math.min(...[...versions.values()].map(({ source }) => source.order));
	return [...pages].sort(
		([nameA, a], [nameB, b]) =>
			order(a) - order(b) || nameA.localeCompare(nameB),
	)[0]![0];
}

/** Groups the files into pages and gives each its address. The pages keep the order of their plugins. */
function entriesOf({ files, generated }: LibraryOptions): Entry[] {
	const sets = new Map<string | undefined, Map<string, Map<string, Version>>>();
	for (const { plugin, locale, page, text } of files) {
		const read = readDoc(text, page);
		const body = read.body.replace(
			GENERATED,
			(_comment, part: string) => generated?.(part, locale) ?? "",
		);
		const pages = sets.get(plugin) ?? new Map<string, Map<string, Version>>();
		const versions = pages.get(page) ?? new Map<string, Version>();
		versions.set(locale, {
			source: { ...read, body },
			headings: lazy(() => headingsOf(parseDoc(body))),
		});
		pages.set(page, versions);
		sets.set(plugin, pages);
	}
	return [...sets].flatMap(([plugin, pages]) => {
		const main = plugin === undefined ? undefined : mainPage(plugin, pages);
		return [...pages].map(([page, versions]) => ({
			plugin,
			page,
			href:
				plugin === undefined
					? `/docs/${page}`
					: page === main
						? pluginDocsHref(plugin)
						: `${pluginDocsHref(plugin)}/${page}`,
			versions,
		}));
	});
}

/** Builds the library of a set of files. */
export function createDocsLibrary(options: LibraryOptions): DocsLibrary {
	const entries = entriesOf(options);
	const byHref = new Map(entries.map((entry) => [entry.href, entry]));
	const byKey = new Map(
		entries.map((entry) => [keyOf(entry.plugin, entry.page), entry]),
	);
	const rendered = new Map<string, RenderedDoc>();

	/** The address of a link in a version of a page. Its fragment is an anchor of the file it points to. */
	const resolver = (entry: Entry, locale: string) => (href: string) => {
		const link = href.startsWith("#")
			? { page: entry.page, anchor: href.slice(1) }
			: pageLink(href);
		if (link === undefined) {
			return entry.plugin === undefined && href.startsWith("../")
				? new URL(href, REPOSITORY).href
				: href;
		}
		const target = byKey.get(keyOf(entry.plugin, link.page));
		if (target === undefined) return href;
		if (link.anchor === "") return target.href;
		const headings = pick(target, locale)[1].headings();
		const index = headingAt(headings, link.anchor);
		const anchor =
			sharedAnchors(headings, referenceOf(target).headings())[index] ??
			link.anchor;
		return entry === target ? `#${anchor}` : `${target.href}#${anchor}`;
	};

	const render = (entry: Entry, locale: string, version: Version) => {
		const key = `${locale} ${entry.href}`;
		let result = rendered.get(key);
		if (result === undefined) {
			result = renderDoc(version.source.body, {
				reference: referenceOf(entry).headings(),
				resolve: resolver(entry, locale),
			});
			rendered.set(key, result);
		}
		return result;
	};

	const groups = (locale: string): DocsGroup[] => {
		const listed = entries.map((entry) => {
			const { title, audience, order } = pick(entry, locale)[1].source;
			return { entry, order, page: { href: entry.href, title, audience } };
		});
		const group = (id: DocsGroup["id"]): DocsGroup => ({
			id,
			pages: listed
				.filter(({ entry, page }) =>
					id === "plugins"
						? entry.plugin !== undefined
						: entry.plugin === undefined && page.audience === id,
				)
				// Plugins follow each other by name; the pages of one set by their order.
				.sort((a, b) =>
					a.entry.plugin === b.entry.plugin
						? a.order - b.order
						: a.page.title.localeCompare(b.page.title, locale),
				)
				.map(({ page }) => page),
		});
		return (["user", "plugins", "admin", "developer"] as const)
			.map(group)
			.filter(({ pages }) => pages.length > 0);
	};

	return {
		groups,
		page(href, locale) {
			const entry = byHref.get(href);
			if (entry === undefined) return undefined;
			const [language, version] = pick(entry, locale);
			const { nodes, headings } = render(entry, language, version);
			const { title, audience } = version.source;
			return { href, title, audience, locale: language, nodes, headings };
		},
		searchIndex(locale) {
			return groups(locale).flatMap(({ pages }) =>
				pages.flatMap(({ href, title }) => {
					const entry = byHref.get(href)!;
					const [language, version] = pick(entry, locale);
					return render(entry, language, version).sections.flatMap(
						({ heading, text }) =>
							heading === undefined && text === ""
								? []
								: [
										{
											href: heading ? `${href}#${heading.id}` : href,
											page: title,
											heading: heading?.text,
											text,
										},
									],
					);
				}),
			);
		},
	};
}
