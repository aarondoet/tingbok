/*
 * The projection of the text onto the visual model (ADR 0048, ADR 0050): the top-level blocks of
 * `parse(text)`, each with its source span, and the ProseMirror document they make. The visual view
 * always equals the projection of the text, so a text that does not parse shows what the parser
 * produces.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import { Fragment, type Node as ProseNode } from "@tiptap/pm/model";
import { parse } from "#lib/syntax/parse.ts";
import { readFrontMatter, splitBlockContent } from "#lib/syntax/fences.ts";
import { type Marked, publicTitleOf } from "#lib/syntax/internal.ts";
import { fenceFor } from "#lib/syntax/serialize.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	CORE_REGISTRY,
	langOf,
	PROTOCOL_FRONT_MATTER,
	typeNodeName,
	visualSchemaFor,
} from "./schema.ts";

/** A top-level block: its span in the text and its visual node. */
export interface Block {
	readonly start: number;
	readonly end: number;
	readonly node: ProseNode;
}

/** The separator between blocks when a visual edit writes blocks back as text. */
export const BLOCK_SEPARATOR = "\n\n";

/** An ATX heading on one line: its marker (group 1), a space or tab, and the text (group 2). */
const ATX_HEADING = /^(#{1,6})[ \t]+(.*)$/;

/** The brace group a heading may end with, and the spaces around it. */
const HEADING_ATTRIBUTES = /^(.*?)([ \t]*\{[^{}\n]*\}[ \t]*)$/;

/** A closing fence line: at least three backticks or tildes, nothing else. */
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** How undelimited content is read, as a block type declares it. */
type Bare = "yaml" | "markdown" | "text";

/** What the parser says about a block beyond its type: the marks of an internal part. */
interface Marks {
	readonly internal: boolean;
	readonly own: boolean;
}

/** The text nodes of a text, none for an empty one (ProseMirror refuses empty text nodes). */
function textContent(
	schema: ReturnType<typeof visualSchemaFor>["schema"],
	text: string,
) {
	return text === "" ? [] : [schema.text(text)];
}

/** The marks of a parsed node, as the visual model keeps them. */
function marksOf(node: Marked & { malformed?: { internal?: boolean } }): Marks {
	const flags = node.attributes?.flags ?? [];
	return {
		internal: node.access === "internal",
		own:
			flags.includes("internal") ||
			(node.attributes === undefined && node.malformed?.internal === true),
	};
}

/**
 * The content of a fence and its split into front matter and body. Returns undefined when the
 * front matter is not readable: such a block is shown as a raw block.
 */
function fenceContent(
	source: string,
	bare: Bare,
): { frontMatter: string | null; body: string } | undefined {
	const newline = source.indexOf("\n");
	if (newline === -1) {
		return { frontMatter: null, body: "" };
	}
	let content = source.slice(newline + 1);
	const last = content.slice(content.lastIndexOf("\n") + 1);
	if (CLOSING_FENCE.test(last)) {
		content = content.slice(0, content.length - last.length);
	}
	const split = splitBlockContent(content, bare);
	if (split.frontMatter.error !== undefined) {
		return undefined;
	}
	if (content.split("\n")[0] !== "---") {
		return { frontMatter: null, body: content };
	}
	return { frontMatter: split.frontMatter.source, body: split.body };
}

/**
 * The visual node of a parsed top-level block. A heading is shown as a heading only when its source is
 * one ATX line (a setext heading is raw); a block of a registered type is shown as that
 * type's node; anything else is a raw block.
 */
function nodeFor(
	child: Marked & {
		type: string;
		lang?: string | null;
		depth?: number;
		attributes?: unknown;
		value?: unknown;
	},
	source: string,
	registry: SyntaxRegistry,
	schema: ReturnType<typeof visualSchemaFor>["schema"],
): ProseNode {
	const marks = marksOf(
		child as Marked & { malformed?: { internal?: boolean } },
	);
	if (child.type === "yaml") {
		// The protocol's own front matter is a form when it reads; otherwise it is raw text.
		const yaml = child.value as string;
		if (readFrontMatter(yaml).error === undefined) {
			return schema.nodes[PROTOCOL_FRONT_MATTER]?.create({
				...marks,
				frontMatter: yaml,
			}) as ProseNode;
		}
	}
	if (child.type === "paragraph") {
		return schema.nodes.paragraph?.create(
			{ ...marks },
			textContent(schema, source),
		) as ProseNode;
	}
	const lang = child.lang ?? undefined;
	const registration = lang === undefined ? undefined : registry.blockFor(lang);
	if (
		lang !== undefined &&
		registration !== undefined &&
		child.type === "block"
	) {
		const bare = registration.contribution.bare ?? "markdown";
		const parts = fenceContent(source, bare);
		if (parts !== undefined) {
			return schema.nodes[typeNodeName(lang)]?.create(
				{
					...marks,
					own: lang === "internal" || marks.own,
					frontMatter: parts.frontMatter,
				},
				textContent(schema, parts.body),
			) as ProseNode;
		}
	}
	if (child.type === "heading") {
		const atx = ATX_HEADING.exec(source);
		if (atx !== null) {
			const rest = atx[2] as string;
			const split =
				child.attributes === undefined
					? undefined
					: HEADING_ATTRIBUTES.exec(rest);
			const visible =
				split === null || split === undefined ? rest : (split[1] as string);
			const braces =
				split === null || split === undefined ? "" : (split[2] as string);
			return schema.nodes.heading?.create(
				{
					...marks,
					level: child.depth,
					attributes: braces,
					publicTitle: publicTitleOf(child) ?? null,
				},
				textContent(schema, visible),
			) as ProseNode;
		}
	}
	return schema.nodes.rawBlock?.create(
		{ ...marks },
		textContent(schema, source),
	) as ProseNode;
}

/**
 * The top-level blocks of a text, in document order. A text without blocks (empty, or only blank
 * lines) has one empty paragraph at its end, so every text has at least one block.
 */
export function blocksOf(
	text: string,
	registry: SyntaxRegistry = CORE_REGISTRY,
): Block[] {
	const { schema } = visualSchemaFor(registry);
	const children = parse(text, registry.parseOptions).children;
	if (children.length === 0) {
		return [
			{
				start: text.length,
				end: text.length,
				node: schema.nodes.paragraph?.create() as ProseNode,
			},
		];
	}
	return children.map((child) => {
		const position = child.position as {
			start: { offset: number };
			end: { offset: number };
		};
		const start = position.start.offset;
		const end = position.end.offset;
		return {
			start,
			end,
			node: nodeFor(child as never, text.slice(start, end), registry, schema),
		};
	});
}

/** The visual document of a text: the nodes of `blocksOf(text, registry)`. */
export function projectDocument(
	text: string,
	registry: SyntaxRegistry = CORE_REGISTRY,
): ProseNode {
	const { schema } = visualSchemaFor(registry);
	return schema.nodes.doc?.create(
		null,
		blocksOf(text, registry).map((block) => block.node),
	) as ProseNode;
}

/** Whether a top-level node is a paragraph without text. */
export function isEmptyParagraph(node: ProseNode): boolean {
	return node.type.name === "paragraph" && node.content.size === 0;
}

/**
 * The index of the user's empty line: the empty paragraph that the bridge shows in this client's view
 * only (see `VisualBridge.openLine`). A text with blocks never projects an empty paragraph, so an empty
 * paragraph beside other blocks is that line. The single empty paragraph of an empty text is not.
 */
export function emptyLineOf(doc: ProseNode): number | undefined {
	const index =
		doc.childCount < 2 ? -1 : doc.children.findIndex(isEmptyParagraph);
	return index < 0 ? undefined : index;
}

/** A document without the top-level block at `index`; with no index, the document itself. */
export function withoutBlock(
	doc: ProseNode,
	index: number | undefined,
): ProseNode {
	return index === undefined
		? doc
		: doc.copy(Fragment.from(doc.children.filter((_node, at) => at !== index)));
}

/**
 * The blocks of a text as a view shows them: the user's empty line in `doc`, when there is one, is a
 * block without text at its place, so the blocks match the top-level nodes of `doc` one to one.
 */
export function viewBlocksOf(
	text: string,
	doc: ProseNode,
	registry: SyntaxRegistry = CORE_REGISTRY,
): Block[] {
	const blocks = blocksOf(text, registry);
	const line = emptyLineOf(doc);
	if (line !== undefined) {
		const at = blocks[line - 1]?.end ?? 0;
		blocks.splice(line, 0, { start: at, end: at, node: doc.child(line) });
	}
	return blocks;
}

/**
 * The Markdown of a block of a registered type: its fence, the front matter (when it has one) and
 * the body, in the fence length that the body needs.
 */
export function typeBlockText(
	lang: string,
	frontMatter: string | null,
	body: string,
): string {
	const content = `${frontMatter === null ? "" : frontMatterText(frontMatter)}${body}`;
	const fence = fenceFor(content);
	const closing = content === "" || content.endsWith("\n") ? "" : "\n";
	return `${fence}${lang}\n${content}${closing}${fence}`;
}

/** The front matter with its delimiters, one line of YAML per line. */
function frontMatterText(source: string): string {
	const yaml = source === "" || source.endsWith("\n") ? source : `${source}\n`;
	return `---\n${yaml}---\n`;
}

/**
 * The Markdown of one visual node. A heading gets its `#` marker and its attribute group back; a
 * block of a registered type gets its fence; every other node is its own text.
 */
export function blockText(node: ProseNode): string {
	if (node.type.name === PROTOCOL_FRONT_MATTER) {
		// The protocol's front matter ends its line, as the blocks join with a blank line.
		const yaml = String(node.attrs.frontMatter);
		return `---\n${yaml === "" || yaml.endsWith("\n") ? yaml : `${yaml}\n`}---`;
	}
	if (node.type.name === "heading") {
		const marker = "#".repeat(Number(node.attrs.level));
		const attributes = String(node.attrs.attributes ?? "").trimStart();
		const text = node.textContent;
		if (attributes === "") {
			return `${marker} ${text}`;
		}
		return text === ""
			? `${marker} ${attributes}`
			: `${marker} ${text} ${attributes}`;
	}
	const lang = langOf(node.type.name);
	if (lang !== undefined) {
		return typeBlockText(
			lang,
			(node.attrs.frontMatter as string | null) ?? null,
			node.textContent,
		);
	}
	return node.textContent;
}

/** The Markdown of the blocks `from` to `to` (exclusive), joined as blocks. */
export function blocksText(doc: ProseNode, from: number, to: number): string {
	const parts: string[] = [];
	for (let index = from; index < to; index += 1) {
		parts.push(blockText(doc.child(index)));
	}
	return parts.join(BLOCK_SEPARATOR);
}

/**
 * The blocks that differ between two visual documents: the first differing index, and the end of
 * the differing range in each (exclusive). Blocks equal at both ends are outside the range.
 */
export function changedRange(
	before: ProseNode,
	after: ProseNode,
): { first: number; oldEnd: number; newEnd: number } {
	const oldCount = before.childCount;
	const newCount = after.childCount;
	const shortest = Math.min(oldCount, newCount);
	let first = 0;
	while (first < shortest && before.child(first).eq(after.child(first))) {
		first += 1;
	}
	let trailing = 0;
	while (
		trailing < shortest - first &&
		before
			.child(oldCount - 1 - trailing)
			.eq(after.child(newCount - 1 - trailing))
	) {
		trailing += 1;
	}
	return { first, oldEnd: oldCount - trailing, newEnd: newCount - trailing };
}
