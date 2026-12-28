/*
 * The page-level fold store (SPEC §7.7): which headings are collapsed on one protocol page. The panes of
 * the page (the visual editor, the source editor and later the preview) share one store, so collapsing a
 * section in one pane collapses it in every other.
 *
 * The state is local to the page: it is never written to the text, the awareness, storage, cookies, the
 * URL or the server. A heading is never identified by its index or its text: each collapsed heading holds
 * `Y.RelativePosition`s on the characters of its heading line. The entry survives while one of those
 * characters survives and the line is still a heading; it is dropped otherwise. A heading that is deleted
 * and re-inserted with identical text in the same applied update (a reorder by another collaborator)
 * inherits the entry.
 */
import * as Y from "@y/y";
import { SvelteSet } from "svelte/reactivity";
import { blocksOf, type Block } from "./bridge/projection.ts";
import { CORE_REGISTRY } from "./bridge/schema.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { foldableIndices, headingLevel, isFoldable } from "./fold-model.ts";

/** One collapsed heading: where its line is, and the heading's text when it was last seen. */
interface Entry {
	anchors: Y.RelativePosition[];
	source: string;
}

/** A change of the text, as the observer of the text gets it. */
type Change = { readonly transaction: Y.Transaction };

export interface FoldStore {
	/** The protocol's text, which the store follows. */
	readonly ytext: Y.Node;
	/**
	 * A counter that changes whenever the collapsed headings change, local or remote. Reading it in a
	 * reactive context makes the reader update.
	 */
	readonly version: number;
	/** The text offsets of the collapsed heading lines (any level), in document order. */
	collapsedStarts(): number[];
	/** Whether the heading line that starts at `start` is collapsed. */
	isCollapsed(start: number): boolean;
	/**
	 * Collapses or expands the foldable heading that starts at `start`. Returns false (and changes nothing)
	 * when no foldable heading starts there.
	 */
	setCollapsed(start: number, collapsed: boolean): boolean;
	/**
	 * What `collapseAll` and `expandAll` last left the page in, or undefined before the first of them. They can be
	 * used while the text is still on its way, and whoever sets the first state of the page asks here.
	 */
	readonly chosen: "collapsed" | "expanded" | undefined;
	/** Collapses every foldable heading (agenda items and subheadings). */
	collapseAll(): void;
	/** Expands every heading. */
	expandAll(): void;
	/** Makes exactly these heading lines collapsed; the other entries are dropped. */
	replaceCollapsed(starts: readonly number[]): void;
	/** Calls `listener` after the collapsed headings change. Returns the unsubscribe. */
	subscribe(listener: () => void): () => void;
	/** Stops following the text. */
	destroy(): void;
}

/**
 * Whether the change inserted every character of a block. A heading that was deleted and written again
 * in the same update is then the same line, as a reorder by another collaborator produces.
 */
function insertedBy(ytext: Y.Node, change: Change, block: Block): boolean {
	for (let offset = block.start; offset < block.end; offset += 1) {
		const { item } = Y.createRelativePositionFromTypeIndex(ytext, offset);
		if (
			item === null ||
			!change.transaction.insertSet.has(item.client, item.clock)
		) {
			return false;
		}
	}
	return true;
}

/** Creates the fold store of a protocol text, which it follows from now on. */
export function createFoldStore(
	ytext: Y.Node,
	registry: SyntaxRegistry = CORE_REGISTRY,
): FoldStore {
	// A shared text always belongs to a document: its type carries it.
	const doc = ytext.doc as Y.Doc;
	let entries: Entry[] = [];
	let version = $state(0);
	let chosen: FoldStore["chosen"];
	const listeners = new SvelteSet<() => void>();

	const notify = () => {
		version += 1;
		for (const listener of listeners) {
			listener();
		}
	};

	/** The relative positions of every character of a heading line. */
	const anchorsOf = (start: number, end: number): Y.RelativePosition[] => {
		const anchors: Y.RelativePosition[] = [];
		for (let offset = start; offset < end; offset += 1) {
			anchors.push(Y.createRelativePositionFromTypeIndex(ytext, offset));
		}
		return anchors;
	};

	/** Whether the character an anchor points at still exists (a deleted one still resolves). */
	const alive = (anchor: Y.RelativePosition): boolean => {
		// An anchor of a heading character always has an item; a null one is not alive.
		const struct = anchor.item !== null && doc.store.getItem(anchor.item);
		return struct instanceof Y.Item && !struct.deleted;
	};

	/** The heading block an entry's surviving characters are in, or undefined when it has none. */
	const resolve = (
		entry: Entry,
		blocks: readonly Block[],
	): Block | undefined => {
		let first: number | undefined;
		for (const anchor of entry.anchors) {
			const absolute = alive(anchor)
				? Y.createAbsolutePositionFromRelativePosition(anchor, doc)
				: null;
			if (
				absolute !== null &&
				(first === undefined || absolute.index < first)
			) {
				first = absolute.index;
			}
		}
		if (first === undefined) {
			return undefined;
		}
		const block = blocks.find(
			(candidate) => first >= candidate.start && first < candidate.end,
		);
		return block !== undefined && headingLevel(block) !== undefined
			? block
			: undefined;
	};

	/** Follows a text change: prunes the entries whose heading is gone and moves the inherited ones. */
	const follow = (change: Change) => {
		if (entries.length === 0) {
			return;
		}
		const text = ytext.toString();
		const blocks = blocksOf(text, registry);
		const claimed = new SvelteSet<number>();
		const kept: Entry[] = [];
		const lost: Entry[] = [];
		for (const entry of entries) {
			const block = resolve(entry, blocks);
			if (block !== undefined && !claimed.has(block.start)) {
				claimed.add(block.start);
				kept.push({
					anchors: entry.anchors,
					source: text.slice(block.start, block.end),
				});
			} else if (block === undefined) {
				lost.push(entry);
			}
		}
		for (const entry of lost) {
			const match = blocks.find(
				(block) =>
					headingLevel(block) !== undefined &&
					!claimed.has(block.start) &&
					text.slice(block.start, block.end) === entry.source &&
					insertedBy(ytext, change, block),
			);
			if (match !== undefined) {
				claimed.add(match.start);
				kept.push({
					anchors: anchorsOf(match.start, match.end),
					source: entry.source,
				});
			}
		}
		const changed = kept.length !== entries.length || lost.length > 0;
		entries = kept;
		if (changed) {
			notify();
		}
	};

	const observer = (change: Change) => {
		follow(change);
	};
	ytext.observe(observer);

	/** The foldable heading at `start`, with its block, or undefined. */
	const foldableAt = (start: number, blocks: readonly Block[]) => {
		const index = blocks.findIndex((block) => block.start === start);
		const block = blocks[index];
		return block !== undefined && isFoldable(headingLevel(block))
			? block
			: undefined;
	};

	/** The entry of a heading line, if it is collapsed. */
	const entryAt = (start: number, blocks: readonly Block[]) =>
		entries.find((entry) => resolve(entry, blocks)?.start === start);

	const collapse = (block: Block, text: string): void => {
		entries.push({
			anchors: anchorsOf(block.start, block.end),
			source: text.slice(block.start, block.end),
		});
	};

	return {
		ytext,
		get version() {
			return version;
		},
		collapsedStarts() {
			if (entries.length === 0) {
				return [];
			}
			const text = ytext.toString();
			const blocks = blocksOf(text, registry);
			const starts: number[] = [];
			for (const entry of entries) {
				const block = resolve(entry, blocks);
				if (block !== undefined) {
					starts.push(block.start);
				}
			}
			return starts.sort((a, b) => a - b);
		},
		isCollapsed(start) {
			return entryAt(start, blocksOf(ytext.toString(), registry)) !== undefined;
		},
		setCollapsed(start, collapsed) {
			const text = ytext.toString();
			const blocks = blocksOf(text, registry);
			const block = foldableAt(start, blocks);
			if (block === undefined) {
				return false;
			}
			const existing = entryAt(start, blocks);
			if (collapsed && existing === undefined) {
				collapse(block, text);
				notify();
			} else if (!collapsed && existing !== undefined) {
				entries = entries.filter((entry) => entry !== existing);
				notify();
			}
			return true;
		},
		get chosen() {
			return chosen;
		},
		collapseAll() {
			chosen = "collapsed";
			const text = ytext.toString();
			const blocks = blocksOf(text, registry);
			let added = false;
			for (const index of foldableIndices(blocks)) {
				const block = blocks[index] as Block;
				if (entryAt(block.start, blocks) === undefined) {
					collapse(block, text);
					added = true;
				}
			}
			if (added) {
				notify();
			}
		},
		expandAll() {
			chosen = "expanded";
			if (entries.length > 0) {
				entries = [];
				notify();
			}
		},
		replaceCollapsed(starts) {
			const text = ytext.toString();
			const blocks = blocksOf(text, registry);
			entries = [];
			for (const start of starts) {
				const block = foldableAt(start, blocks);
				if (block !== undefined && entryAt(start, blocks) === undefined) {
					collapse(block, text);
				}
			}
			notify();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		destroy() {
			ytext.unobserve(observer);
			listeners.clear();
		},
	};
}
