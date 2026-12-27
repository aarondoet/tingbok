/*
 * The preview of a protocol text (SPEC 7.4): the top-level blocks of `parse(text)`, each with its span in
 * the text and what the preview shows for it. Headings carry their level and plain title, so the preview
 * can offer the fold toggles of SPEC 7.7; the blocks of a registered type carry their lang, source,
 * attributes and body for the plugin's renderer; every other block is HTML, rendered through the same
 * remark-rehype pipeline the PDF export uses (sanitised, so the output is safe to insert).
 *
 * The blocks line up one to one with `blocksOf(text)` (the projection the fold model reads), because both
 * come from `parse(text)` with the same options: index n is the same block in both.
 *
 * Pure: no I/O, no `Date`, no globals beyond the unified processors built once below.
 */
import type {
	Element as HastElement,
	Root as HastRoot,
	RootContent as HastContent,
} from "hast";
import type { Root, RootContent } from "mdast";
import type { PluginId } from "@tingbok/plugin-sdk";
import remarkRehype from "remark-rehype";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { agendaOf } from "#lib/syntax/agenda.ts";
import { INTERNAL_LANG } from "#lib/syntax/internal.ts";
import { parse, type ParseOptions } from "#lib/syntax/parse.ts";
import { STATUS_CLASS } from "./attributes.ts";
import { type Display, STATUS_NODE, type StatusNode } from "./display.ts";

/** A top-level block of the preview. Offsets are in the text. */
export type PreviewBlock =
	| {
			readonly kind: "heading";
			readonly start: number;
			readonly end: number;
			readonly level: number;
			/** The heading's title as plain text. */
			readonly title: string;
			/** The agenda item's anchor (level 2 only): what names it to plugins and in links. */
			readonly anchor?: string;
	  }
	| {
			readonly kind: "html";
			readonly start: number;
			readonly end: number;
			/** The sanitised tree of the block (rendered as nodes, never as an HTML string). */
			readonly nodes: readonly HastContent[];
	  }
	| {
			readonly kind: "block";
			readonly start: number;
			readonly end: number;
			/** The plugin whose block type it is. */
			readonly plugin: PluginId;
			/** The block's type, as its `lang` (for a plugin's renderer). */
			readonly lang: string;
			/** The fence text of the whole block. */
			readonly source: string;
			/** The validated front matter of the block (empty when it has none or it is invalid). */
			readonly attributes: Readonly<Record<string, unknown>>;
			/** The body as text, without the fences and the front matter. */
			readonly body: string;
			/** The blocks inside core's `internal` fence, which holds a part of the protocol. */
			readonly children?: readonly PreviewBlock[];
	  }
	| {
			/** The protocol's front matter: metadata the preview does not show. */
			readonly kind: "hidden";
			readonly start: number;
			readonly end: number;
	  };

/** Nodes the Markdown parser adds beyond mdast. */
interface CustomNode {
	readonly type: string;
	readonly value?: string;
	readonly name?: string;
	readonly target?: string;
	readonly children?: CustomNode[];
}

/** A registered block as the parser returns it, with the fields the preview reads. */
export interface BlockNode {
	readonly type: "block";
	readonly pluginId: string;
	readonly lang: string;
	readonly frontMatter: {
		readonly source: string;
		readonly data: Record<string, unknown>;
		readonly error?: string;
	};
	readonly position: { start: { offset: number }; end: { offset: number } };
	readonly bodyOffset: number;
	readonly body?: string;
	/** The nodes of a Markdown body. */
	readonly children?: RootContent[];
}

/** The closing fence line of a block, which the body does not include. */
const CLOSING_FENCE = /\r?\n?[ \t]*(`{3,}|~{3,})[ \t]*$/;

/** The text of a node: its own value, or the text of its children. */
function textOf(node: CustomNode | RootContent): string {
	const custom = node as CustomNode;
	if (typeof custom.value === "string") return custom.value;
	return (custom.children ?? []).map(textOf).join("");
}

/** Handlers for the nodes the parser adds; the rest use remark-rehype's own. */
const HANDLERS = {
	// A mention or a #tag shows as written.
	mention: (_state: unknown, node: CustomNode) =>
		textElement("span", String(node.value)),
	tag: (_state: unknown, node: CustomNode) =>
		textElement("span", String(node.value)),
	// A reference no plugin resolves (`display.ts` replaces the others).
	wikiLink: (_state: unknown, node: CustomNode) =>
		textElement("span", `[[${String(node.target)}]]`),
	[STATUS_NODE]: (_state: unknown, node: StatusNode): HastElement => ({
		...textElement("span", node.value),
		properties: { className: [STATUS_CLASS], dataIcon: node.icon },
	}),
};

/** A hast element holding plain text. */
function textElement(tagName: string, value: string): HastElement {
	return {
		type: "element",
		tagName,
		properties: {},
		children: [{ type: "text", value }],
	};
}

/** What the sanitiser lets through: its default, and the marks of a task's status. */
const SANITIZE = {
	...defaultSchema,
	attributes: {
		...defaultSchema.attributes,
		span: [["className", STATUS_CLASS] as [string, string], "dataIcon"],
	},
};

/** Markdown to sanitised hast, then to HTML. Built once: the processors hold no state between calls. */
const toHast = unified()
	.use(remarkRehype, { handlers: HANDLERS as never })
	.use(rehypeSanitize, SANITIZE);
const toHtml = unified().use(rehypeStringify);

/** The sanitised tree of one top-level node of the parse. */
export function nodesOf(node: RootContent): HastContent[] {
	const tree = toHast.runSync({
		type: "root",
		children: [node],
	} as Root) as HastRoot;
	return tree.children;
}

/** The HTML of a sanitised tree, for tests and for printing the preview's text. */
export function htmlOfNodes(nodes: readonly HastContent[]): string {
	return toHtml.stringify({ type: "root", children: [...nodes] } as HastRoot);
}

/** The body text of a registered block: the text after its front matter, before the closing fence. */
export function bodyOf(block: BlockNode, text: string): string {
	if (block.body !== undefined) return block.body;
	const end = block.position.end.offset;
	return text.slice(block.bodyOffset, end).replace(CLOSING_FENCE, "");
}

/** Whether a node is a block of a registered type, which the parser marks with `type: "block"`. */
export function isBlock(node: RootContent): node is RootContent & BlockNode {
	return (node as unknown as BlockNode).type === "block";
}

/**
 * The preview blocks of a text, in document order. `options` are the parser options of the syntax
 * registry (`registry.parseOptions`), so the blocks match `blocksOf(text, registry)` one to one. `display`
 * prepares them for a reader; it is left out where only the structure matters.
 */
export function previewBlocks(
	text: string,
	options: ParseOptions = {},
	display: Display = (tree) => tree,
): PreviewBlock[] {
	const tree = parse(text, options);
	const anchors = new Map(
		agendaOf(tree).map((item) => [item.startOffset, item.anchor]),
	);
	const blockOf = (node: RootContent): PreviewBlock => {
		const position = node.position as {
			start: { offset: number };
			end: { offset: number };
		};
		const start = position.start.offset;
		const end = position.end.offset;
		if (node.type === "yaml") {
			return { kind: "hidden", start, end };
		}
		if (node.type === "heading") {
			return {
				kind: "heading",
				start,
				end,
				level: node.depth,
				title: textOf(node as unknown as CustomNode),
				...(node.depth === 2 ? { anchor: anchors.get(start) } : {}),
			};
		}
		if (isBlock(node)) {
			const block = node as unknown as BlockNode;
			return {
				kind: "block",
				start,
				end,
				plugin: block.pluginId as PluginId,
				lang: block.lang,
				source: text.slice(start, end),
				attributes:
					block.frontMatter.error === undefined ? block.frontMatter.data : {},
				body: bodyOf(block, text),
				...(block.lang === INTERNAL_LANG
					? { children: block.children!.map(blockOf) }
					: {}),
			};
		}
		return { kind: "html", start, end, nodes: nodesOf(node) };
	};
	return display(tree).children.map(blockOf);
}
