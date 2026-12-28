/*
 * How `ctx.protocols.edit` reads and writes a protocol's text: the engine of the SDK's draft on the real parser
 * and the structured edits. The operations themselves are the SDK's (`createProtocolDraft`). Pure.
 */
import {
	ProtocolDraftError,
	type DraftBlock,
	type DraftId,
} from "@tingbok/plugin-sdk";
import type { DraftEngine } from "@tingbok/plugin-sdk/runtime";
import type { ListItem, Node, Root } from "mdast";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { agendaOf } from "./agenda.ts";
import { findTrailingBlock } from "./attributes.ts";
import { blockViewOf, updateBlock } from "./block-edit.ts";
import { type Edit, editedText, markRewritten } from "./edit.ts";
import type { BlockNode } from "./fences.ts";
import { frontMatterEdit } from "./frontmatter-edit.ts";
import { parse } from "./parse.ts";
import type { SyntaxRegistry } from "./registry.ts";
import type { WikiLink } from "./wiki-link.ts";

/** The source of a tree's leading front matter; `undefined` without one. */
function yamlSourceOf(tree: Root): string | undefined {
	const first = tree.children[0] as
		{ type: string; value?: string } | undefined;
	return first?.type === "yaml" ? first.value : undefined;
}

/** A front matter's keys: empty without one, `undefined` when it is not a readable mapping. */
function mappingOf(
	yamlSource: string | undefined,
): Record<string, unknown> | undefined {
	if (yamlSource === undefined) return {};
	try {
		const data: unknown = parseYaml(yamlSource) ?? {};
		return typeof data === "object" && !Array.isArray(data)
			? (data as Record<string, unknown>)
			: undefined;
	} catch {
		return undefined;
	}
}

/** The leading front matter of a text: `undefined` when it cannot be read as a mapping. */
export function frontMatterOf(
	text: string,
	registry: SyntaxRegistry,
): Record<string, unknown> | undefined {
	return mappingOf(yamlSourceOf(parse(text, registry.parseOptions)));
}

/** The text with one key of its leading front matter changed (`undefined` removes it), or with a new front matter. */
export function withFrontMatterKey(
	text: string,
	key: string,
	value: unknown,
	registry: SyntaxRegistry,
): string {
	const yamlSource = yamlSourceOf(parse(text, registry.parseOptions));
	if (yamlSource === undefined && value === undefined) return text;
	const edit: Edit =
		yamlSource !== undefined
			? frontMatterEdit(0, yamlSource, key, value)
			: (tree) => {
					const node = { type: "yaml", value: stringifyYaml({ [key]: value }) };
					tree.children.unshift(node as never);
					markRewritten([node]);
				};
	return editedText(text, edit, registry);
}

/** The attribute group that ends a heading, written as `## Title {…}` or underlined; empty without one. */
function attributesOf(heading: string): string {
	const title = heading.replace(/\r?\n[^\n]*$/, "").trimEnd();
	return findTrailingBlock(title)?.group ?? "";
}

/** A readable block of a tree, with the nodes above it. */
interface Found {
	readonly block: BlockNode;
	readonly path: readonly object[];
	readonly view: DraftBlock;
}

/** The blocks of a tree whose front matter can be read, in order, at any depth. */
function blocksOf(
	tree: Root,
	source: string,
	registry: SyntaxRegistry,
): Found[] {
	const found: Found[] = [];
	const visit = (nodes: readonly unknown[], path: readonly object[]) => {
		for (const node of nodes) {
			const candidate = node as BlockNode & { children?: unknown[] };
			const here = [...path, candidate];
			const view =
				candidate.type === "block"
					? blockViewOf(candidate, source, registry)
					: undefined;
			if (view !== undefined) {
				found.push({
					block: candidate,
					path: here,
					view: {
						position: found.length,
						lang: registry.blockFor(candidate.lang)!.contribution.lang!,
						internal: candidate.access === "internal",
						...view,
					},
				});
			}
			visit(candidate.children ?? [], here);
		}
	};
	visit(tree.children, []);
	return found;
}

/** An ID of a tree, and how to change it in the tree. */
interface FoundId extends DraftId {
	/** The nodes a change rewrites: the node that holds the ID and those above it. */
	readonly path: readonly object[];
	/** Writes another ID, or takes it away with `null`. */
	write(next: string | null): void;
}

/** The IDs of a tree's blocks, task lines and references, in order, at any depth. */
function idsOf(tree: Root, source: string, registry: SyntaxRegistry) {
	const found: FoundId[] = [];
	const visit = (nodes: unknown[], path: readonly object[]) => {
		// A reference without its ID is replaced by its text.
		for (const [index, node] of nodes.entries()) {
			const here = [...path, node as object];
			const { type, children } = node as Node & { children?: unknown[] };
			if (type === "wikiLink") {
				const link = node as WikiLink;
				found.push({
					id: link.target,
					kind: "reference",
					path: here,
					write: (next) => {
						if (next === null) {
							nodes[index] = { type: "text", value: link.target };
						} else {
							link.target = next;
						}
					},
				});
			} else if (type === "listItem") {
				const item = node as ListItem;
				const { attributes } = item;
				if (item.status !== undefined && attributes?.id !== undefined) {
					found.push({
						id: attributes.id,
						kind: "item",
						path: here,
						write: (next) => {
							const changed = { ...attributes };
							if (next === null) delete changed.id;
							else changed.id = next;
							item.attributes = changed;
						},
					});
				}
			} else if (type === "block") {
				const block = node as unknown as BlockNode;
				const view = blockViewOf(block, source, registry);
				if (typeof view?.data.id === "string") {
					found.push({
						id: view.data.id,
						kind: "item",
						path: here,
						write: (next) => {
							const data: Record<string, unknown> = { ...view.data };
							if (next === null) delete data.id;
							else data.id = next;
							updateBlock(block, view, { data }, registry);
						},
					});
				}
			}
			visit(children ?? [], here);
		}
	};
	visit(tree.children, []);
	return found;
}

/** The engine of a draft on the instance's document format. */
export function draftEngine(registry: SyntaxRegistry): DraftEngine {
	return {
		frontMatter: (text) => frontMatterOf(text, registry) ?? {},
		withFrontMatter(text, key, value) {
			if (frontMatterOf(text, registry) === undefined) {
				throw new ProtocolDraftError(
					"invalid-input",
					"The front matter of the protocol cannot be read",
				);
			}
			return withFrontMatterKey(text, key, value, registry);
		},
		sections(text) {
			const tree = parse(text, registry.parseOptions);
			const headings = tree.children.filter(
				(node) => node.type === "heading" && node.depth === 2,
			);
			// Parsed nodes always have offsets.
			const offset = (index: number, side: "start" | "end") =>
				headings[index]!.position![side].offset!;
			return agendaOf(tree).map((row, index) => {
				const start = offset(index, "start");
				const headingEnd = offset(index, "end");
				return {
					anchor: row.anchor,
					title: row.internalTitle ?? row.title,
					internal: row.internal,
					attributes: attributesOf(text.slice(start, headingEnd)),
					start,
					headingEnd,
					end:
						index + 1 < headings.length
							? offset(index + 1, "start")
							: text.length,
				};
			});
		},
		blocks: (text) =>
			blocksOf(parse(text, registry.parseOptions), text, registry).map(
				({ view }) => view,
			),
		withBlock: (text, position, update) =>
			editedText(
				text,
				(tree) => {
					const { block, path, view } = blocksOf(tree, text, registry)[
						position
					]!;
					updateBlock(block, view, update, registry);
					markRewritten(path);
				},
				registry,
			),
		withoutBlock: (text, position, markdown) =>
			editedText(
				text,
				(tree) => {
					const { block, path } = blocksOf(tree, text, registry)[position]!;
					const above = path.slice(0, -1);
					const { children } = (above.at(-1) ?? tree) as {
						children: unknown[];
					};
					const nodes = parse(markdown, registry.parseOptions).children;
					// They have the positions of their own text, so they are written canonically.
					markRewritten([...above, ...nodes]);
					children.splice(children.indexOf(block), 1, ...nodes);
				},
				registry,
			),
		ids: (text) =>
			idsOf(parse(text, registry.parseOptions), text, registry).map(
				({ id, kind }) => ({ id, kind }),
			),
		withIds: (text, names) =>
			editedText(
				text,
				(tree) => {
					for (const { id, path, write } of idsOf(tree, text, registry)) {
						const next = names.get(id);
						if (next === undefined || next === id) continue;
						write(next);
						markRewritten(path);
					}
				},
				registry,
			),
		attributesOf: (title) => attributesOf(title),
	};
}
