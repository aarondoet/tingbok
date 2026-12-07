/*
 * The `toMarkdown` side of the in-repo syntax and of the GFM parts the parser reads: the wiki-link
 * `[[T-17]]`, the inline tokens (`@name`, `#tag` and the plugins' triggers, which keep their source
 * text as `value`) and the GFM extensions the parser uses. Together with the task-line handlers
 * (`taskline.ts`) they let `remark-stringify` write back every node the parser makes.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import { gfmAutolinkLiteralToMarkdown } from "mdast-util-gfm-autolink-literal";
import { gfmFootnoteToMarkdown } from "mdast-util-gfm-footnote";
import { gfmStrikethroughToMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";

/** A node whose written form is its source text, which the tokeniser kept as `value`. */
interface ValueNode {
	value: string;
}

/** A wiki-link node, written back as the brackets around its target. */
interface WikiLinkNode {
	target: string;
}

/** The handlers of the in-repo nodes: a wiki-link is `[[target]]`, a token is its value. */
export const documentHandlers = {
	wikiLink(node: unknown): string {
		return `[[${(node as WikiLinkNode).target}]]`;
	},
	mention(node: unknown): string {
		return (node as ValueNode).value;
	},
	tag(node: unknown): string {
		return (node as ValueNode).value;
	},
};

/**
 * The `toMarkdownExtensions` of the document format: the GFM writers for the parts GFM the parser
 * reads, and the in-repo handlers. Passed through unified's `toMarkdownExtensions` data, since
 * `remark-stringify` takes its extensions that way.
 */
export const documentExtensions = [
	gfmAutolinkLiteralToMarkdown(),
	gfmFootnoteToMarkdown(),
	gfmStrikethroughToMarkdown(),
	gfmTableToMarkdown(),
	{ handlers: documentHandlers },
];
