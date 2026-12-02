/** Turns a message's flat part list into a tree for rendering markup. */
import type { Part } from "./runtime.ts";

export type MarkupNode = {
	name: string;
	options: Record<string, unknown>;
	/** `null` for a standalone tag (`{#br/}`). */
	children: Node[] | null;
};
export type Node = string | MarkupNode;

/** Nests the parts between each open and close tag (the compiler guarantees balanced markup). */
export function toTree(parts: readonly Part[]): Node[] {
	const root: Node[] = [];
	const stack: Node[][] = [root];
	for (const part of parts) {
		const current = stack.at(-1)!;
		if (typeof part === "string") {
			current.push(part);
		} else if (part.kind === "standalone") {
			current.push({ name: part.name, options: part.options, children: null });
		} else if (part.kind === "open") {
			const node: MarkupNode = {
				name: part.name,
				options: part.options,
				children: [],
			};
			current.push(node);
			stack.push(node.children!);
		} else if (stack.length > 1) {
			stack.pop();
		}
	}
	return root;
}
