/*
 * The ghost preview of shorthand in the visual editor: while the caret is at the end of a paragraph
 * that is a shorthand line expanding to something, the expansion is drawn after the caret as ghost
 * text. It is a decoration, never document text, and Tab does the expansion (as it does in the source
 * editor). The preview is hidden in a read-only editor, which expands nothing.
 */
import { Plugin, type Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { expand } from "#lib/syntax/expand.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { ghostOfLine } from "../source/shorthand.ts";

type ExpandContext = Parameters<typeof expand>[2];

export type ShorthandGhostOptions = {
	registry: SyntaxRegistry;
	/** The locale, the zone and the clock of an expansion, read at each use. */
	context: () => ExpandContext;
	/** Whether the preview is shown: not in a read-only editor. */
	enabled: () => boolean;
};

/** The ghost text: hidden from assistive technology, the live region announces an expansion. */
function ghostElement(text: string): HTMLElement {
	const span = document.createElement("span");
	span.className = "visual-shorthand-ghost";
	span.setAttribute("aria-hidden", "true");
	span.textContent = text;
	return span;
}

/**
 * Whether the selection is a caret at the end of a paragraph: the only place where a shorthand line
 * expands (Tab) and previews its expansion, as in the source editor.
 */
export function caretAtParagraphEnd(selection: Selection): boolean {
	const { $head } = selection;
	return (
		selection.empty &&
		$head.parent.type.name === "paragraph" &&
		$head.parentOffset === $head.parent.content.size
	);
}

/** The plugin that draws the ghost preview after the caret of a shorthand paragraph. */
export function shorthandGhost(options: ShorthandGhostOptions): Plugin {
	return new Plugin({
		props: {
			decorations: (state) => {
				const { selection } = state;
				if (!options.enabled() || !caretAtParagraphEnd(selection)) {
					return DecorationSet.empty;
				}
				const { $head } = selection;
				const block = $head.parent;
				const ghost = ghostOfLine(
					block.textContent,
					options.registry,
					options.context(),
				);
				if (ghost === undefined) return DecorationSet.empty;
				return DecorationSet.create(state.doc, [
					Decoration.widget($head.pos, () => ghostElement(ghost), {
						side: 1,
						ignoreSelection: true,
					}),
				]);
			},
		},
	});
}
