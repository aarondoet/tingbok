/*
 * The visual model of the bridge (ADR 0048): one ProseMirror node per top-level Markdown block.
 *
 * The schema is built from Tiptap extensions, so the editor's headless state (`getSchema`, the
 * ProseMirror state and transactions) is the one the visual editor will use (the visual editor of the editors task, Tiptap on ProseMirror). No view is
 * mounted: the bridge runs in Node and in the browser alike.
 *
 * - `paragraph` holds the block's Markdown source as text (inline syntax is literal text);
 * - `heading` holds the text after its `#` marker, and its `level` attribute the marker's length;
 * - `rawBlock` holds any other block's source verbatim (code, tables, lists, invalid fragments).
 */
import { Node, getSchema } from "@tiptap/core";

/** The text node; Tiptap's own Text extension is the same one-line definition. */
const text = Node.create({
	name: "text",
	group: "inline",
});

const doc = Node.create({
	name: "doc",
	topNode: true,
	content: "block+",
});

const paragraph = Node.create({
	name: "paragraph",
	group: "block",
	content: "text*",
});

const heading = Node.create({
	name: "heading",
	group: "block",
	content: "text*",
	addAttributes() {
		return {
			level: { default: 2 },
		};
	},
});

const rawBlock = Node.create({
	name: "rawBlock",
	group: "block",
	content: "text*",
	code: true,
});

/** The extensions the bridge's schema is made of. */
export const bridgeExtensions = [doc, paragraph, heading, rawBlock, text];

/** The bridge's ProseMirror schema, derived from the extensions. */
export const bridgeSchema = getSchema(bridgeExtensions);
