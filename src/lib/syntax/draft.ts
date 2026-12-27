/*
 * How `ctx.protocols.edit` reads and writes a protocol's text: the engine of the SDK's draft on the real parser
 * and the structured edits. The operations themselves are the SDK's (`createProtocolDraft`). Pure.
 */
import { ProtocolDraftError, type DraftBlock } from "@tingbok/plugin-sdk";
import type { DraftEngine } from "@tingbok/plugin-sdk/runtime";
import type { Root } from "mdast";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { agendaOf } from "./agenda.ts";
import { findTrailingBlock } from "./attributes.ts";
import { blockViewOf, updateBlock } from "./block-edit.ts";
import { type Edit, editedText, markRewritten } from "./edit.ts";
import type { BlockNode } from "./fences.ts";
import { frontMatterEdit } from "./frontmatter-edit.ts";
import { parse } from "./parse.ts";
import type { SyntaxRegistry } from "./registry.ts";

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
		attributesOf: (title) => attributesOf(title),
	};
}
