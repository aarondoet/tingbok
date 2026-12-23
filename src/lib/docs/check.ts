/*
 * The completeness check of the documentation (`npm run docs:completeness-check`): every page exists in German
 * and English with a valid front matter and the same headings, every link reaches a page and a section, and the
 * pages the documentation must have are there.
 *
 * Pure: `scripts/docs-check.ts` reads the files.
 */
import type { DocFile } from "./library.ts";
import {
	type DocHeading,
	type DocSource,
	generatedParts,
	headingAt,
	headingsOf,
	linksOf,
	pageLink,
	parseDoc,
	readDoc,
	sameStructure,
} from "./source.ts";

/** The languages every page is written in. */
export const DOCS_LOCALES = ["en", "de"] as const;

/** The pages the documentation must have. */
export const REQUIRED_PAGES: readonly string[] = [
	"getting-started",
	"writing-protocols",
	"cheat-sheet",
	"editors",
	"diagnostics",
	"collaboration",
	"history",
	"publishing",
	"accessibility",
	"meeting-types",
	"permissions",
	"search-engines",
	"api-keys",
	"webhooks",
	"data-export",
	"installing-plugins",
	"multiple-instances",
	"rest-api",
	"plugin-development",
];

/** Routes under `/docs` that are not pages of their own. */
const ROUTES = new Set(["/docs", "/docs/api", "/docs/search"]);

interface Version {
	readonly name: string;
	readonly source: DocSource;
	readonly headings: readonly DocHeading[];
	readonly links: readonly string[];
}

/** The problems of a set of files; empty when the documentation is complete. `plugins` must have a guide. */
export function checkDocs(
	files: readonly DocFile[],
	{
		plugins,
		required = REQUIRED_PAGES,
	}: { plugins: readonly string[]; required?: readonly string[] },
): string[] {
	const problems: string[] = [];
	const sets = new Map<string, Map<string, Version>>();
	const versions = new Map<string, Version>();
	for (const { plugin = "core", locale, page, text } of files) {
		const source = readDoc(text, page);
		const tree = parseDoc(source.body);
		const version: Version = {
			name: `${plugin} ${locale}/${page}.md`,
			source,
			headings: headingsOf(tree),
			links: linksOf(tree),
		};
		versions.set(`${plugin} ${page} ${locale}`, version);
		const pages = sets.get(plugin) ?? new Map<string, Version>();
		pages.set(page, version);
		sets.set(plugin, pages);
	}

	for (const page of required) {
		if (!sets.get("core")?.has(page)) {
			problems.push(`core: the page ${page}.md is missing`);
		}
	}
	for (const plugin of plugins) {
		if (!sets.has(plugin)) problems.push(`${plugin}: the plugin has no guide`);
	}

	/** Whether a page of a set has an anchor in a language (any page when the link names none). */
	const reaches = (
		plugin: string,
		page: string,
		locale: string,
		anchor: string,
	): boolean => {
		const target = versions.get(`${plugin} ${page} ${locale}`);
		return (
			target !== undefined &&
			(anchor === "" || headingAt(target.headings, anchor) !== -1)
		);
	};

	for (const [plugin, pages] of sets) {
		for (const page of pages.keys()) {
			for (const locale of DOCS_LOCALES) {
				const version = versions.get(`${plugin} ${page} ${locale}`);
				if (version === undefined) {
					problems.push(`${plugin} ${locale}/${page}.md is missing`);
					continue;
				}
				for (const key of version.source.issues) {
					problems.push(
						`${version.name}: the front-matter key "${key}" is missing or invalid`,
					);
				}
				for (const href of version.links) {
					const link = href.startsWith("#")
						? { page, anchor: href.slice(1) }
						: pageLink(href);
					// An address in the app uses the anchors every language shares: the English ones.
					const [path, anchor = ""] = href.split("#") as [string, string?];
					const found = link
						? reaches(plugin, link.page, locale, link.anchor)
						: !href.startsWith("/docs") ||
							ROUTES.has(path) ||
							reaches("core", path.slice("/docs/".length), "en", anchor);
					if (!found) problems.push(`${version.name}: broken link ${href}`);
				}
			}
			const [en, de] = DOCS_LOCALES.map((locale) =>
				versions.get(`${plugin} ${page} ${locale}`),
			);
			if (en === undefined || de === undefined) continue;
			if (!sameStructure(en.headings, de.headings)) {
				problems.push(
					`${de.name}: the headings differ from the English page (${de.headings.length} and ${en.headings.length}, or other levels)`,
				);
			}
			for (const key of ["order", "audience"] as const) {
				if (en.source[key] !== de.source[key]) {
					problems.push(`${de.name}: "${key}" differs from the English page`);
				}
			}
			if (
				generatedParts(en.source.body).join() !==
				generatedParts(de.source.body).join()
			) {
				problems.push(
					`${de.name}: the generated parts differ from the English page`,
				);
			}
		}
	}
	return problems;
}
