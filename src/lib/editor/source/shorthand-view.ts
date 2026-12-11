/*
 * Shorthand in the source editor: a ghost preview of the expansion after the caret of a shorthand
 * line, and Tab (or Mod-Enter) at the end of such a line to replace it. A failed expansion leaves the
 * text as it is and announces the reason. Tab only consumes the key when it expands, so a failed or
 * non-shorthand Tab still moves the focus: the keyboard is never trapped.
 */
import { Prec, type Extension } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import type { expand } from "#lib/syntax/expand.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { messageText } from "./messages.ts";
import { expandLine } from "./shorthand.ts";

type ExpandContext = Parameters<typeof expand>[2];

export type ShorthandOptions = {
	registry: SyntaxRegistry;
	/** The locale, the zone and the clock of an expansion, read at each use. */
	context: () => ExpandContext;
	/** Tells the user what happened (a live region announces it). */
	announce: (message: string) => void;
	/** Keeps the expansion a step of its own in the undo history. */
	undoManager: { stopCapturing(): void };
};

/** The ghost text: the canonical text of the expansion, on one line. */
class GhostText extends WidgetType {
	constructor(readonly text: string) {
		super();
	}

	eq(other: GhostText): boolean {
		return other.text === this.text;
	}

	toDOM(): HTMLElement {
		const span = document.createElement("span");
		span.className = "cm-shorthand-ghost";
		span.setAttribute("aria-hidden", "true");
		span.textContent = this.text;
		return span;
	}
}

/** The ghost text of a multi-line expansion: its lines joined with a return mark. */
export function ghostTextOf(text: string): string {
	return text.split("\n").join(" ↵ ");
}

/** The ghost preview: shown when the caret is at the end of a shorthand line that expands. */
function ghostFor(view: EditorView, options: ShorthandOptions): DecorationSet {
	const { state } = view;
	const selection = state.selection.main;
	// A read-only editor expands nothing, so it previews nothing.
	if (state.readOnly || !selection.empty) return Decoration.none;
	const line = state.doc.lineAt(selection.head);
	if (selection.head !== line.to) return Decoration.none;
	const result = expandLine(line.text, options.registry, options.context());
	if (result === undefined || !result.ok) return Decoration.none;
	return Decoration.set([
		Decoration.widget({
			widget: new GhostText(ghostTextOf(result.text)),
			side: 1,
		}).range(line.to),
	]);
}

const ghostPlugin = (options: ShorthandOptions) =>
	ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = ghostFor(view, options);
			}

			update(update: ViewUpdate): void {
				if (
					update.docChanged ||
					update.selectionSet ||
					update.startState.readOnly !== update.state.readOnly
				) {
					this.decorations = ghostFor(update.view, options);
				}
			}
		},
		{ decorations: (plugin) => plugin.decorations },
	);

/**
 * Expands the line at the caret, when it is a shorthand line with the caret at its end. `consume`
 * says whether a failure takes the key (Mod-Enter) or leaves it to the focus (Tab).
 */
function expandAtCaret(
	view: EditorView,
	options: ShorthandOptions,
	consume: boolean,
): boolean {
	const { state } = view;
	const selection = state.selection.main;
	if (!selection.empty) return false;
	const line = state.doc.lineAt(selection.head);
	if (selection.head !== line.to) return false;
	const context = options.context();
	const shown = { locale: context.locale, timeZone: context.timeZone };
	const result = expandLine(line.text, options.registry, context);
	if (result === undefined) return false;
	if (!result.ok) {
		options.announce(
			messageText("source_editor_expand_failed", shown, {
				reason: messageText(result.reason.key, shown, result.reason.inputs),
			}),
		);
		return consume;
	}
	options.undoManager.stopCapturing();
	view.dispatch({
		changes: { from: line.from, to: line.to, insert: result.text },
		selection: { anchor: line.from + result.text.length },
		userEvent: "input.expand",
	});
	options.undoManager.stopCapturing();
	options.announce(
		[
			messageText("source_editor_expanded", shown),
			...result.warnings.map((warning) =>
				messageText(warning.key, shown, warning.inputs),
			),
		].join(". "),
	);
	return true;
}

/** The shorthand extension: the ghost preview and the Tab and Mod-Enter bindings. */
export function shorthandExtension(options: ShorthandOptions): Extension {
	return [
		ghostPlugin(options),
		Prec.high(
			keymap.of([
				// Read-only: no expansion, so Tab moves the focus as it does on any other line.
				{
					key: "Tab",
					run: (view) =>
						!view.state.readOnly && expandAtCaret(view, options, false),
				},
				{
					key: "Mod-Enter",
					run: (view) =>
						!view.state.readOnly && expandAtCaret(view, options, true),
				},
			]),
		),
	];
}
