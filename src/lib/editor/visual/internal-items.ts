/*
 * The marks of single list items in the visual editor: each marked item and its children
 * get a tint and an "Internal" chip with its lock icon, so the state is never colour alone. A list is a
 * raw block; the decorations are drawn over its text and change nothing in the document.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { markedItemScopes } from "./list-items.ts";
import { internalChip } from "./nodeviews.ts";

/** The class of the text of a marked item and its children. */
export const INTERNAL_ITEM_CLASS = "visual-internal-item";

/** The decorations of the marked list items of every raw block of a document. */
export function internalItemDecorations(doc: ProseNode): DecorationSet {
	const decorations: Decoration[] = [];
	doc.forEach((node, offset) => {
		if (node.type.name !== "rawBlock") return;
		// The text of a raw block starts one position inside the block.
		const start = offset + 1;
		for (const scope of markedItemScopes(node.textContent)) {
			decorations.push(
				Decoration.inline(start + scope.start, start + scope.end, {
					class: INTERNAL_ITEM_CLASS,
				}),
				Decoration.widget(start + scope.start, () => internalChip(), {
					side: -1,
					ignoreSelection: true,
				}),
			);
		}
	});
	return DecorationSet.create(doc, decorations);
}

/** The plugin that draws the internal marks of the list items. */
export function internalItems(): Plugin {
	return new Plugin({
		props: {
			decorations: (state) => internalItemDecorations(state.doc),
		},
	});
}
