/*
 * A page of the in-app documentation as its Markdown file holds it: the front matter (`title`, `order`,
 * `audience`) and the body, its headings and its links.
 *
 * Headings get the same anchors in every language: the anchors of the English page, matched by position.
 * So a help link, a bookmark and a change of language all reach the same section. In the files, links use the
 * anchors GitHub gives the headings of that file, so they work there as well.
 *
 * Pure: the files are read by the build (the app) or by `scripts/docs-check.ts`.
 */
import type { Root, RootContent } from "mdast";
import * as v from "valibot";
import { parse as parseYaml } from "yaml";
import type { BlockTable } from "#lib/syntax/fences.ts";
import { parse } from "#lib/syntax/parse.ts";
import { ruleAnchor } from "#lib/syntax/rule-docs.ts";

/** Who a page is written for. Every page is public; the audience only groups and labels it. */
export const AUDIENCES = ["user", "admin", "developer"] as const;
export type Audience = (typeof AUDIENCES)[number];

const frontMatterSchema = v.object({
	title: v.pipe(v.string(), v.trim(), v.minLength(1)),
	order: v.pipe(v.number(), v.integer()),
	audience: v.picklist(AUDIENCES),
});

/** A page's front matter and its body. */
export interface DocSource {
	readonly title: string;
	readonly order: number;
	readonly audience: Audience;
	readonly body: string;
	/** The front-matter keys that are missing or invalid; their values above are fallbacks. */
	readonly issues: readonly string[];
}

/** A heading of a page below its title. */
export interface DocHeading {
	readonly level: number;
	readonly text: string;
}

/** A page without an `order` goes after every page that has one. */
const LAST = 1000;

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;

/** No block types: in the documentation every fence is an example, shown as code. */
const NO_BLOCKS: BlockTable = { find: () => undefined, fingerprint: "docs" };

/** The tree of a page's Markdown. */
export const parseDoc = (body: string): Root =>
	parse(body, { blocks: NO_BLOCKS });

/** The plain text of a Markdown node. */
export function textOf(node: unknown): string {
	const { value, children } = node as { value?: string; children?: unknown[] };
	return value ?? (children ?? []).map(textOf).join("");
}

/** Whether a node is the page's title, which the page shows from its front matter. */
export const isTitle = (node: RootContent): boolean =>
	node.type === "heading" && node.depth === 1;

function frontMatterOf(text: string): Record<string, unknown> {
	try {
		const data: unknown = parseYaml(text);
		return typeof data === "object" && data !== null
			? (data as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/**
 * Reads a page. A missing or invalid key has a fallback (the first heading or `name` as the title, the last
 * place, the users), so a third-party plugin's page without front matter is still shown.
 */
export function readDoc(text: string, name: string): DocSource {
	const match = FRONT_MATTER.exec(text);
	const body = match === null ? text : text.slice(match[0].length);
	const data = frontMatterOf(match?.[1] ?? "");
	const parsed = v.safeParse(frontMatterSchema, data);
	if (parsed.success) return { ...parsed.output, body, issues: [] };
	const valid = <K extends keyof typeof frontMatterSchema.entries>(key: K) => {
		const result = v.safeParse(frontMatterSchema.entries[key], data[key]);
		return result.success
			? (result.output as v.InferOutput<typeof frontMatterSchema>[K])
			: undefined;
	};
	const heading = parseDoc(body).children.find(isTitle);
	return {
		title: valid("title") ?? (heading ? textOf(heading) : name),
		order: valid("order") ?? LAST,
		audience: valid("audience") ?? "user",
		body,
		issues: Object.keys(frontMatterSchema.entries).filter(
			(key) =>
				valid(key as keyof typeof frontMatterSchema.entries) === undefined,
		),
	};
}

/** The headings of a tree below the title, in order. */
export function headingsOf(tree: Root): DocHeading[] {
	return tree.children.flatMap((node) =>
		node.type === "heading" && node.depth > 1
			? [{ level: node.depth, text: textOf(node) }]
			: [],
	);
}

/** A lint rule's ID as a heading: its anchor is the target of the rule's help link. */
const RULE_ID = /^[a-z0-9-]+(?::[a-z0-9-]+)?\/[a-z0-9-]+$/;

/** The anchors of headings in their own page: GitHub's, except for rule IDs. A repeated one gets a number. */
export function anchorsOf(headings: readonly DocHeading[]): string[] {
	const seen = new Map<string, number>();
	return headings.map(({ text }) => {
		const anchor = RULE_ID.test(text)
			? ruleAnchor(text)
			: text
					.trim()
					.toLowerCase()
					.replace(/[^\p{L}\p{N}\s_-]/gu, "")
					.replace(/\s/g, "-");
		const count = seen.get(anchor) ?? 0;
		seen.set(anchor, count + 1);
		return count === 0 ? anchor : `${anchor}-${count}`;
	});
}

/** The place of the heading a link's fragment names (as GitHub writes it), or -1. */
export function headingAt(
	headings: readonly DocHeading[],
	fragment: string,
): number {
	let anchor: string;
	try {
		anchor = decodeURIComponent(fragment);
	} catch {
		return -1;
	}
	return anchorsOf(headings).indexOf(anchor);
}

/** Whether two versions of a page have the same headings: as many, with the same levels. */
export const sameStructure = (
	a: readonly DocHeading[],
	b: readonly DocHeading[],
): boolean =>
	a.length === b.length &&
	a.every((heading, index) => heading.level === b[index]!.level);

/**
 * The anchors the headings of a page get: those of the reference version (English) at the same places. A page
 * whose headings do not match the reference keeps its own.
 */
export function sharedAnchors(
	headings: readonly DocHeading[],
	reference: readonly DocHeading[],
): string[] {
	return anchorsOf(sameStructure(headings, reference) ? reference : headings);
}

/** The target of a link to another page of the same folder: `webhooks.md#events`. */
export function pageLink(
	href: string,
): { page: string; anchor: string } | undefined {
	const match = /^(?:\.\/)?([a-z0-9-]+)\.md(?:#(.+))?$/.exec(href);
	return match === null
		? undefined
		: { page: match[1]!, anchor: match[2] ?? "" };
}

/** Every link target of a tree, in order. */
export function linksOf(tree: Root): string[] {
	const links: string[] = [];
	const visit = (node: unknown): void => {
		const { type, url, children } = node as {
			type: string;
			url?: string;
			children?: unknown[];
		};
		if (type === "link") links.push(url!);
		for (const child of children ?? []) visit(child);
	};
	visit(tree);
	return links;
}

/** The comment that the app replaces with generated Markdown, such as `<!-- generated:block-types -->`. */
export const GENERATED = /<!-- generated:([a-z-]+) -->/g;

/** The generated parts a page asks for, in order. */
export const generatedParts = (body: string): string[] =>
	[...body.matchAll(GENERATED)].map((match) => match[1]!);
