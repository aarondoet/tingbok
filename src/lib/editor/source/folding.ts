/*
 * The fold state in the source editor (SPEC §7.7). The sections of collapsed headings are replaced by
 * the same summary the visual editor shows, a button at each foldable heading toggles it, and Ctrl/Cmd
 * with Alt and the bracket keys collapse or expand every heading. The state is the page's fold store;
 * this module only shows it.
 */
import {
	type Extension,
	type Range,
	type Text,
	EditorSelection,
	EditorState,
	StateEffect,
	StateField,
	type Transaction,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	WidgetType,
} from "@codemirror/view";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { blocksOf, type Block } from "../bridge/projection.ts";
import type { FoldStore } from "../fold.svelte.ts";
import {
	foldedBlocks,
	headingLevel,
	isFoldable,
	sectionEnd,
	summaryOf,
	type FoldSummary,
	visibleOwner,
} from "../fold-model.ts";
import { type LabelOf, summaryElement } from "../fold-summary.ts";

/** Tells the fold field that the fold state changed. */
const refresh = StateEffect.define<null>();

export interface SourceFoldOptions {
	readonly store: FoldStore;
	readonly registry: SyntaxRegistry;
	/** The prefix of the ids of the summaries in this editor. */
	readonly idPrefix: string;
	/** Labels a block type in the summary. */
	readonly labelOf: LabelOf;
	/** Tells the user what a fold action did. */
	readonly announce: (message: string) => void;
}

/** The summary line that replaces a collapsed section, the same text as in the visual editor. */
class SummaryWidget extends WidgetType {
	constructor(
		readonly id: string,
		readonly summary: FoldSummary,
		readonly labelOf: LabelOf,
	) {
		super();
	}

	eq(other: SummaryWidget): boolean {
		return (
			other.id === this.id &&
			JSON.stringify(other.summary) === JSON.stringify(this.summary)
		);
	}

	toDOM(): HTMLElement {
		return summaryElement(this.id, this.summary, this.labelOf);
	}
}

/**
 * The toggle of a foldable heading, shown at the start of its line. It is a button in the text, so it is
 * in the tab order and its name and state are the toggle's, as in the visual editor. CodeMirror's gutter
 * is hidden from assistive technology, so the toggle cannot be there.
 */
class ToggleWidget extends WidgetType {
	constructor(
		readonly start: number,
		readonly collapsed: boolean,
		readonly item: boolean,
		readonly title: string,
		readonly toggle: (start: number, collapsed: boolean) => void,
	) {
		super();
	}

	eq(other: ToggleWidget): boolean {
		return (
			other.start === this.start &&
			other.collapsed === this.collapsed &&
			other.item === this.item &&
			other.title === this.title
		);
	}

	toDOM(): HTMLElement {
		const wrap = document.createElement("span");
		wrap.contentEditable = "false";
		const button = document.createElement("button");
		button.type = "button";
		button.className = "source-fold-toggle";
		button.setAttribute("aria-expanded", String(!this.collapsed));
		button.setAttribute(
			"aria-label",
			this.collapsed
				? this.item
					? m.fold_expand_item({ title: this.title })
					: m.fold_expand_subheading({ title: this.title })
				: this.item
					? m.fold_collapse_item({ title: this.title })
					: m.fold_collapse_subheading({ title: this.title }),
		);
		const chevron = document.createElement("span");
		chevron.setAttribute("aria-hidden", "true");
		chevron.textContent = this.collapsed ? "▸" : "▾";
		button.append(chevron);
		button.addEventListener("click", () => {
			this.toggle(this.start, !this.collapsed);
		});
		wrap.append(button);
		return wrap;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

/** The title of a heading line: its text without the marker. */
function titleOf(line: string): string {
	return line.replace(/^#+[ \t]+/, "");
}

/** Computes the decorations of the text: the toggles, the summaries and the hidden lines. */
function decorate(doc: Text, options: SourceFoldOptions): DecorationSet {
	const { store, registry, idPrefix, labelOf, announce } = options;
	const text = doc.toString();
	const blocks = blocksOf(text, registry);
	const { collapsed, hidden } = foldedBlocks(blocks, store.collapsedStarts());
	const decorations: Range<Decoration>[] = [];
	const toggle = (start: number, value: boolean) => {
		store.setCollapsed(start, value);
		announce(value ? m.fold_announce_collapsed() : m.fold_announce_expanded());
	};
	blocks.forEach((block: Block, index) => {
		const level = headingLevel(block);
		if (!isFoldable(level)) {
			return;
		}
		decorations.push(
			Decoration.widget({
				widget: new ToggleWidget(
					block.start,
					collapsed.has(index),
					level === 2,
					titleOf(doc.lineAt(block.start).text),
					toggle,
				),
				side: -1,
			}).range(block.start),
		);
		if (!collapsed.has(index) || hidden[index]) {
			return;
		}
		const end = sectionEnd(blocks, index);
		const summary = summaryOf(text, blocks, index);
		// The summary sits at the end of the heading line, as a block after it.
		decorations.push(
			Decoration.widget({
				widget: new SummaryWidget(
					`${idPrefix}-summary-${index}`,
					summary,
					labelOf,
				),
				block: true,
				side: 1,
			}).range(block.end),
		);
		const last = blocks[end - 1];
		if (end - 1 > index && last !== undefined) {
			// The hidden lines: from the line after the heading to the end of the section's last block.
			decorations.push(
				Decoration.replace({ block: true }).range(block.end + 1, last.end),
			);
		}
	});
	return Decoration.set(decorations, true);
}

/**
 * Collapse all and expand all: the bracket keys with Ctrl or Cmd and Alt. The physical key is matched, so
 * the shortcut is the same on every keyboard layout, as in the visual editor.
 */
function foldShortcut(options: SourceFoldOptions): Extension {
	return EditorView.domEventHandlers({
		keydown(event) {
			if (
				(event.ctrlKey || event.metaKey) &&
				event.altKey &&
				(event.code === "BracketLeft" || event.code === "BracketRight")
			) {
				event.preventDefault();
				if (event.code === "BracketLeft") {
					options.store.collapseAll();
					options.announce(m.fold_announce_collapsed_all());
				} else {
					options.store.expandAll();
					options.announce(m.fold_announce_expanded_all());
				}
				return true;
			}
			return false;
		},
	});
}

/**
 * Keeps the selection out of a hidden section: a transaction that leaves the caret in one moves it to
 * the end of the heading that hides it, in the same change.
 */
function keepCaretVisible(options: SourceFoldOptions): Extension {
	const { store, registry } = options;
	return EditorState.transactionFilter.of((tr: Transaction) => {
		if (store.collapsedStarts().length === 0) {
			return tr;
		}
		const doc = tr.newDoc;
		const blocks = blocksOf(doc.toString(), registry);
		const head = tr.newSelection.main.head;
		const caret = blocks.findLastIndex((block) => block.start <= head);
		if (caret < 0) {
			return tr;
		}
		const { collapsed, hidden } = foldedBlocks(blocks, store.collapsedStarts());
		const owner = hidden[caret]
			? visibleOwner(blocks, hidden, collapsed, caret)
			: undefined;
		const target = owner === undefined ? undefined : blocks[owner];
		if (target === undefined) {
			return tr;
		}
		return [
			tr,
			{
				selection: EditorSelection.cursor(target.end),
				sequential: true,
			},
		];
	});
}

/**
 * The fold extension of the source editor: the field of the decorations and the gutter buttons, the caret
 * rule, the shortcut, and the subscription that redraws the page when the fold state changes.
 */
export function foldExtension(options: SourceFoldOptions): Extension {
	const field = StateField.define<DecorationSet>({
		create: (state) => decorate(state.doc, options),
		update: (value, tr) =>
			tr.docChanged || tr.effects.some((effect) => effect.is(refresh))
				? decorate(tr.newDoc, options)
				: value,
		provide: (self) => EditorView.decorations.from(self),
	});
	const subscription = ViewPlugin.define((view) => {
		let alive = true;
		const unsubscribe = options.store.subscribe(() => {
			// A change from the Yjs text can arrive inside an update of the view: redraw after it.
			queueMicrotask(() => {
				if (alive) {
					view.dispatch({ effects: refresh.of(null) });
				}
			});
		});
		return {
			destroy() {
				alive = false;
				unsubscribe();
			},
		};
	});
	return [
		field,
		subscription,
		keepCaretVisible(options),
		foldShortcut(options),
	];
}
