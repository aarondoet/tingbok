/*
 * The visual editor's view of the page's fold state (SPEC §7.7): the blocks a collapsed heading hides,
 * the summary after each collapsed heading, the caret rule, and the controls the heading views use. The
 * state itself is the page's fold store; this module only shows it.
 *
 * The ids of the markup (the section a toggle controls, the summary it describes) are derived from the
 * block index, so they are unique within this editor and stay out of the text.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import {
	type EditorState,
	Plugin,
	PluginKey,
	TextSelection,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { blocksOf, type Block } from "../bridge/projection.ts";
import type { VisualBridge } from "../bridge/bridge.ts";
import type { FoldStore } from "../fold.svelte.ts";
import {
	type FoldSummary,
	headingLevel,
	hiddenBlocks,
	isFoldable,
	summaryOf,
	visibleOwner,
} from "../fold-model.ts";

/** The plugin key of the fold decorations; a transaction carrying its meta recomputes them. */
export const foldKey = new PluginKey("visual-fold");

/** The fold state of the current text: its blocks, the collapsed ones and the hidden ones. */
interface FoldState {
	readonly blocks: readonly Block[];
	readonly collapsed: ReadonlySet<number>;
	readonly hidden: readonly boolean[];
}

/** The fold state of the store's text. */
function foldStateOf(store: FoldStore, registry: SyntaxRegistry): FoldState {
	const blocks = blocksOf(store.ytext.toString(), registry);
	const starts = new Set(store.collapsedStarts());
	const collapsed = new Set(
		blocks.flatMap((block, index) =>
			starts.has(block.start) && isFoldable(headingLevel(block)) ? [index] : [],
		),
	);
	return { blocks, collapsed, hidden: hiddenBlocks(blocks, collapsed) };
}

/** What a heading view needs from the fold state. Blocks are addressed by their top-level index. */
export interface FoldControls {
	/** Whether the block at `index` is a foldable heading that is collapsed; undefined for other blocks. */
	isCollapsed(index: number): boolean | undefined;
	/** The id of the section a collapsed heading controls, when the section has content. */
	sectionId(index: number): string | undefined;
	/** The id of the summary after a collapsed heading. */
	summaryId(index: number): string;
	/** Collapses or expands the foldable heading at `index`. */
	setCollapsed(index: number, collapsed: boolean): void;
	/** Calls `listener` after the fold state changes. Returns the unsubscribe. */
	subscribe(listener: () => void): () => void;
}

/** The label of a block type in the summary, by its `lang`. */
export type LabelOf = (lang: string) => string;

/**
 * Keeps the caret out of a hidden section: when the caret's block is hidden, it moves to the end of the
 * heading that hides it. A dispatch of the bridge, so every subscriber hears about it.
 */
export function keepCaretVisible(
	bridge: VisualBridge,
	store: FoldStore,
	registry: SyntaxRegistry,
): void {
	const { doc, selection } = bridge.state;
	const state = foldStateOf(store, registry);
	if (state.blocks.length !== doc.childCount) {
		return;
	}
	const caret = doc.resolve(selection.from).index(0);
	const owner = state.hidden[caret]
		? visibleOwner(state.blocks, state.hidden, state.collapsed, caret)
		: undefined;
	if (owner === undefined) {
		return;
	}
	let start = 0;
	for (let index = 0; index < owner; index += 1) {
		start += doc.child(index).nodeSize;
	}
	const end = start + 1 + doc.child(owner).content.size;
	bridge.dispatch(bridge.state.tr.setSelection(TextSelection.create(doc, end)));
}

/**
 * The controls of the heading views for one page: they read the store's state, and a change of it goes
 * through the bridge (so the caret rule holds) and is announced.
 */
export function foldControls(
	store: FoldStore,
	bridge: VisualBridge,
	registry: SyntaxRegistry,
	prefix: string,
	announce: (message: string) => void,
): FoldControls {
	return {
		isCollapsed(index) {
			const state = foldStateOf(store, registry);
			return state.blocks[index] === undefined ||
				!isFoldable(headingLevel(state.blocks[index] as Block))
				? undefined
				: state.collapsed.has(index);
		},
		sectionId(index) {
			const state = foldStateOf(store, registry);
			return state.collapsed.has(index) &&
				!state.hidden[index] &&
				state.hidden[index + 1] === true
				? `${prefix}-section-${index}`
				: undefined;
		},
		summaryId(index) {
			return `${prefix}-summary-${index}`;
		},
		setCollapsed(index, collapsed) {
			const block = foldStateOf(store, registry).blocks[index];
			if (block === undefined || !store.setCollapsed(block.start, collapsed)) {
				return;
			}
			keepCaretVisible(bridge, store, registry);
			announce(
				collapsed ? m.fold_announce_collapsed() : m.fold_announce_expanded(),
			);
		},
		subscribe(listener) {
			return store.subscribe(listener);
		},
	};
}

/** A small element with a class and optional text. */
function el(tag: string, className: string, text?: string): HTMLElement {
	const element = document.createElement(tag);
	element.className = className;
	if (text !== undefined) {
		element.textContent = text;
	}
	return element;
}

/** The summary after a collapsed heading: its hidden parts, counted, and the Internal chip. */
function summaryElement(
	id: string,
	summary: FoldSummary,
	labelOf: LabelOf,
): HTMLElement {
	const wrap = el("div", "visual-fold-summary");
	wrap.id = id;
	wrap.contentEditable = "false";
	const parts: string[] = [];
	if (summary.subheadings > 0) {
		parts.push(m.fold_summary_subheadings({ count: summary.subheadings }));
	}
	if (summary.lines > 0) {
		parts.push(m.fold_summary_lines({ count: summary.lines }));
	}
	for (const { lang, count } of summary.types) {
		parts.push(m.fold_summary_type({ count, label: labelOf(lang) }));
	}
	if (parts.length === 0) {
		parts.push(m.fold_summary_empty());
	}
	for (const part of parts) {
		wrap.append(el("span", "visual-fold-part", part));
	}
	if (summary.internal) {
		wrap.append(
			el(
				"span",
				"visual-chip visual-chip-internal",
				m.visual_editor_internal_chip(),
			),
		);
	}
	return wrap;
}

/**
 * The fold plugin: the decorations of the hidden blocks (`hidden`, with the id of the first hidden block
 * of a collapsed heading) and the summary after each visible collapsed heading. They are recomputed on
 * every text change and whenever a transaction carries the fold meta.
 */
export function foldPlugin(
	store: FoldStore,
	registry: SyntaxRegistry,
	prefix: string,
	labelOf: LabelOf,
): Plugin {
	const decorate = (doc: ProseNode): DecorationSet => {
		const state = foldStateOf(store, registry);
		if (state.blocks.length !== doc.childCount) {
			return DecorationSet.empty;
		}
		const { blocks, collapsed, hidden } = state;
		const text = store.ytext.toString();
		const decorations: Decoration[] = [];
		let position = 0;
		doc.forEach((node, _offset, index) => {
			const from = position;
			const to = position + node.nodeSize;
			position = to;
			if (hidden[index]) {
				const attributes: Record<string, string> = { hidden: "" };
				if (collapsed.has(index - 1) && !hidden[index - 1]) {
					attributes.id = `${prefix}-section-${index - 1}`;
				}
				decorations.push(Decoration.node(from, to, attributes));
			}
			if (collapsed.has(index) && !hidden[index]) {
				const summary = summaryOf(text, blocks, index);
				const id = `${prefix}-summary-${index}`;
				decorations.push(
					Decoration.widget(to, () => summaryElement(id, summary, labelOf), {
						side: -1,
						ignoreSelection: true,
						key: `${id}-${JSON.stringify(summary)}`,
					}),
				);
			}
		});
		return DecorationSet.create(doc, decorations);
	};
	return new Plugin({
		key: foldKey,
		state: {
			init: (_config, instance: EditorState) => decorate(instance.doc),
			apply: (tr, value: DecorationSet) =>
				tr.docChanged || tr.getMeta(foldKey) !== undefined
					? decorate(tr.doc)
					: value,
		},
		props: {
			decorations: (state) => foldKey.getState(state),
		},
	});
}
