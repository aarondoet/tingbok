/*
 * The front-matter form: the fields a schema generates, and the structured edit that writes one key
 * of a front matter, the protocol's own or a block's (ADR 0052).
 *
 * The edit writes through the YAML Document of the front matter, so the comments, the key order and
 * the other values survive. It finds its target by the node's index and by the YAML source the form
 * read: when the text has changed since, it changes nothing (a compare-and-set).
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import type { GenericSchema } from "valibot";
import type { Root } from "mdast";
import { Document, isMap, isScalar, parseDocument } from "yaml";
import { type Edit, markRewritten } from "./edit.ts";
import type { FrontMatter } from "./fences.ts";
import { YAML_LAYOUT } from "./serialize.ts";

/** The kinds of input the form shows for a field. */
export type FormKind = "text" | "number" | "boolean" | "choice" | "list";

/** One field of the form: a key of the front matter, its kind and whether it must be filled in. */
export interface FormField {
	readonly key: string;
	readonly kind: FormKind;
	readonly required: boolean;
	/** The values of a `choice` field; empty for the other kinds. */
	readonly options: readonly string[];
}

/** The parts of a Valibot schema the form reads: the entries of an object and the wrappers. */
interface SchemaShape {
	readonly type: string;
	readonly wrapped?: SchemaShape;
	readonly options?: readonly unknown[];
	readonly entries?: Readonly<Record<string, SchemaShape>>;
}

/** The schema under its optional and nullable wrappers. */
function unwrap(schema: SchemaShape): SchemaShape {
	let current = schema;
	while (
		(current.type === "optional" || current.type === "nullable") &&
		current.wrapped !== undefined
	) {
		current = current.wrapped;
	}
	return current;
}

/** The kind of input a field's schema takes. */
function kindOf(schema: SchemaShape): FormKind {
	switch (schema.type) {
		case "picklist":
			return "choice";
		case "boolean":
			return "boolean";
		case "number":
			return "number";
		case "array":
			return "list";
		default:
			return "text";
	}
}

/**
 * The fields of an object schema, one per entry, in the schema's order. An entry is required unless
 * it is optional; a field that is not an object schema has no fields.
 */
export function formFieldsOf(schema: GenericSchema | undefined): FormField[] {
	const entries = (schema as unknown as SchemaShape | undefined)?.entries;
	if (entries === undefined) {
		return [];
	}
	return Object.entries(entries).map(([key, entry]) => {
		const base = unwrap(entry);
		const kind = kindOf(base);
		return {
			key,
			kind,
			required: entry.type !== "optional" && entry.type !== "nullable",
			options:
				kind === "choice"
					? (base.options as readonly unknown[]).map((option) => String(option))
					: [],
		};
	});
}

/** The parts of a `yaml` node or a block the edit reads and writes. */
interface Located {
	type: string;
	value?: unknown;
	frontMatter?: FrontMatter;
}

/** Whether a YAML Document has a key. */
function hasKey(document: Document, key: string): boolean {
	return isMap(document.contents) && document.has(key);
}

/**
 * Sets a key of a YAML Document, or removes it for `undefined`. A scalar keeps its own end-of-line
 * comment when only its value changes; any other value replaces the node.
 */
function setKey(document: Document, key: string, value: unknown): void {
	if (value === undefined) {
		document.delete(key);
		return;
	}
	const current = document.get(key, true);
	if (
		isScalar(current) &&
		(typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean")
	) {
		current.value = value;
		return;
	}
	document.set(key, value);
}

/** Whether a YAML Document holds no key. */
function isEmpty(document: Document): boolean {
	return !isMap(document.contents) || document.contents.items.length === 0;
}

/**
 * Writes one key of the front matter at the top-level node `index` of the tree. `expected` is the
 * YAML source the form read; the edit changes nothing when the node holds other text, when it is not
 * a front matter or a block, or when the front matter is not a mapping. Removing a key that is not
 * there changes nothing either.
 */
export function frontMatterEdit(
	index: number,
	expected: string,
	key: string,
	value: unknown,
): Edit {
	return (tree: Root) => {
		const node = tree.children[index] as unknown as Located | undefined;
		if (node === undefined) {
			return;
		}
		if (node.type === "yaml") {
			if (node.value !== expected) {
				return;
			}
			const document = parseDocument(expected);
			if (
				document.errors.length > 0 ||
				(document.contents !== null && !isMap(document.contents))
			) {
				return;
			}
			if (value === undefined && !hasKey(document, key)) {
				return;
			}
			setKey(document, key, value);
			node.value = isEmpty(document) ? "" : document.toString(YAML_LAYOUT);
			markRewritten([node]);
			return;
		}
		if (node.type === "block" && node.frontMatter !== undefined) {
			const front = node.frontMatter;
			if (front.source !== expected || front.error !== undefined) {
				return;
			}
			const document = front.document ?? new Document({});
			if (value === undefined && !hasKey(document, key)) {
				return;
			}
			setKey(document, key, value);
			// The last key of a block's front matter removes the front matter: the block has none.
			node.frontMatter = isEmpty(document)
				? { source: "", line: front.line, data: {} }
				: {
						...front,
						document,
						source: document.toString(YAML_LAYOUT),
						data: document.toJS(),
					};
			markRewritten([node]);
		}
	};
}
