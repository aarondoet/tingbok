/*
 * The visual model of the bridge (ADR 0048, ADR 0050): one ProseMirror node per kind of top-level
 * block. The schema is built from Tiptap extensions, so the editor's headless state (`getSchema`, the
 * ProseMirror state and transactions) is the one the visual editor mounts. No view is needed: the
 * bridge runs in Node and in the browser alike.
 *
 * - `paragraph` holds the block's Markdown source as text (inline syntax is literal text);
 * - `heading` holds the text after its `#` marker; `level` is the marker's length, `attributes` the
 *   brace group after the text (kept out of the visible text), and `publicTitle` the title the
 *   public version shows (null when there is none);
 * - `rawBlock` holds any other block's source verbatim (lists, code, tables, invalid fragments);
 * - one `block:<lang>` node per block type the syntax registry knows. Its content is the body, and
 *   its `frontMatter` attribute the front matter's YAML (null when the block has none).
 *
 * Every block node carries `internal`, which is true when the block is inside an internal part, and
 * `own`, which is true when the block is itself the mark (a heading with the `internal` attribute,
 * an `internal` fence).
 */
import { Node, type Extensions, getSchema } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { INTERNAL_LANG } from "#lib/syntax/internal.ts";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";

/** The prefix of a block type's node name. */
export const TYPE_NODE_PREFIX = "block:";

/** The node name of a registered block type (its `lang`). */
export function typeNodeName(lang: string): string {
	return `${TYPE_NODE_PREFIX}${lang}`;
}

/** The `lang` of a block type's node, or undefined for the other node types. */
export function langOf(nodeName: string): string | undefined {
	return nodeName.startsWith(TYPE_NODE_PREFIX)
		? nodeName.slice(TYPE_NODE_PREFIX.length)
		: undefined;
}

/** The visual schema of one registry, with the registry it was built from. */
export interface VisualSchema {
	readonly registry: SyntaxRegistry;
	readonly schema: Schema;
}

/** The attributes every block node has. */
const MARK_ATTRIBUTES = {
	internal: { default: false },
	own: { default: false },
};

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
	renderHTML() {
		return ["p", 0];
	},
	addAttributes() {
		return { ...MARK_ATTRIBUTES };
	},
});

const heading = Node.create({
	name: "heading",
	group: "block",
	content: "text*",
	renderHTML({ node }) {
		return [`h${String(node.attrs.level)}`, 0];
	},
	addAttributes() {
		return {
			...MARK_ATTRIBUTES,
			level: { default: 2 },
			attributes: { default: "" },
			publicTitle: { default: null },
		};
	},
});

const rawBlock = Node.create({
	name: "rawBlock",
	group: "block",
	content: "text*",
	code: true,
	renderHTML() {
		return ["pre", 0];
	},
	addAttributes() {
		return { ...MARK_ATTRIBUTES };
	},
});

/** The node name of the protocol's own front matter. */
export const PROTOCOL_FRONT_MATTER = "protocolFrontMatter";

/**
 * The protocol's own front matter (ADR 0052): an atom whose attribute is its YAML, shown as the
 * generated form. It is the first block of a protocol with a readable front matter.
 */
const protocolFrontMatter = Node.create({
	name: PROTOCOL_FRONT_MATTER,
	group: "block",
	atom: true,
	// A selected node is replaced by what is typed next: the caret must not land on the form.
	selectable: false,
	renderHTML() {
		return ["div", { "data-protocol-front-matter": "" }];
	},
	addAttributes() {
		return {
			...MARK_ATTRIBUTES,
			frontMatter: { default: "" },
		};
	},
});

/** The node of one registered block type: its body is its text, its front matter an attribute. */
function typeNode(lang: string) {
	return Node.create({
		name: typeNodeName(lang),
		group: "block",
		content: "text*",
		code: true,
		renderHTML() {
			return ["pre", { "data-block-type": lang }, 0];
		},
		addAttributes() {
			return {
				...MARK_ATTRIBUTES,
				frontMatter: { default: null },
			};
		},
	});
}

/** The core node types; the schema of every registry adds one node per block type to them. */
const CORE_EXTENSIONS: Extensions = [
	doc,
	paragraph,
	heading,
	rawBlock,
	protocolFrontMatter,
	text,
];

const schemas = new WeakMap<SyntaxRegistry, VisualSchema>();

/**
 * The visual schema of a registry: the core node types and one node per registered block type.
 * Cached per registry object, so the schema of a registry is built once.
 */
export function visualSchemaFor(registry: SyntaxRegistry): VisualSchema {
	const cached = schemas.get(registry);
	if (cached !== undefined) {
		return cached;
	}
	// The internal fence is core's own block type, whether or not the registry lists core.
	const types = new Set<string>([INTERNAL_LANG]);
	for (const registration of registry.registrations) {
		const lang = registration.contribution.lang;
		if (lang !== undefined) {
			types.add(lang);
		}
	}
	const extensions: Extensions = [
		...CORE_EXTENSIONS,
		...[...types].sort().map((lang) => typeNode(lang)),
	];
	const built = { registry, schema: getSchema(extensions) };
	schemas.set(registry, built);
	return built;
}

/** The registry of core alone: the schema a text is projected with when no plugin is enabled. */
export const CORE_REGISTRY: SyntaxRegistry = createSyntaxRegistry([]);

/** The schema of core alone. */
export const coreSchema: Schema = visualSchemaFor(CORE_REGISTRY).schema;
