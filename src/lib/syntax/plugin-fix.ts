/*
 * Applying the quick fix of a plugin. The serializer copies the source text of every node that is not marked as
 * rewritten (ADR 0004), and plugins do not know that mark: this finds what a fix changed and marks it, so a fix
 * simply edits the tree, or returns the tree it made. Pure.
 */
import type { ProtocolTree } from "@tingbok/plugin-sdk";
import { updateBlock } from "./block-edit.ts";
import { markRewritten } from "./edit.ts";
import type { BlockNode, FrontMatter } from "./fences.ts";
import type { SyntaxRegistry } from "./registry.ts";

interface Node {
	readonly type: string;
	readonly children?: readonly Node[];
	readonly position?: { start: { offset?: number } };
}

/** The YAML a block's front matter would be written as; one that cannot be read stays as it is. */
const yamlOf = ({ document, error, source }: FrontMatter): string =>
	document === undefined || error !== undefined ? source : String(document);

/** A node with everything below it as text. Two nodes with the same text are written the same. */
const printOf = (node: Node): string =>
	JSON.stringify(node, (key, value: unknown) =>
		key === "frontMatter"
			? {
					data: (value as FrontMatter).data,
					yaml: yamlOf(value as FrontMatter),
				}
			: value,
	);

function visit(node: Node, each: (node: Node) => void): void {
	each(node);
	for (const child of node.children ?? []) visit(child, each);
}

const isBlock = (node: Node): node is Node & BlockNode => node.type === "block";

/** Runs a fix on a freshly parsed tree and marks every node it changed or made, with the nodes around them. */
export function applyPluginFix(
	apply: (tree: ProtocolTree) => ProtocolTree | void,
	tree: ProtocolTree,
	registry: SyntaxRegistry,
): ProtocolTree {
	const prints = new Set<string>();
	/** The front matter of each block as it was, by where the block starts. */
	const before = new Map<number | undefined, { data: string; yaml: string }>();
	visit(tree as unknown as Node, (node) => {
		prints.add(printOf(node));
		if (isBlock(node)) {
			before.set(node.position?.start.offset, {
				data: JSON.stringify(node.frontMatter.data),
				yaml: yamlOf(node.frontMatter),
			});
		}
	});
	const result = apply(tree) ?? tree;
	const changed: Node[] = [];
	visit(result as unknown as Node, (node) => {
		if (!prints.has(printOf(node))) changed.push(node);
	});
	for (const node of changed) {
		if (!isBlock(node)) continue;
		const old = before.get(node.position?.start.offset);
		const data = JSON.stringify(node.frontMatter.data);
		// A fix that changed the data alone: the YAML follows, with its comments and the order of its keys.
		if (old?.yaml === yamlOf(node.frontMatter) && old.data !== data) {
			const view = { data: JSON.parse(old.data), body: "" };
			updateBlock(node, view, { data: JSON.parse(data) }, registry);
		}
	}
	markRewritten(changed);
	return result;
}
