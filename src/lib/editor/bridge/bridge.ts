/*
 * The visual↔source bridge (ADR 0048) for one protocol text.
 *
 * The text (a Yjs text type) is the single truth. The visual view is `projectDocument(text)` at all
 * times:
 * - a text change from anywhere (remote, source editor, undo) re-projects the view, changing only the
 *   nodes that differ (a minimal ProseMirror step, so selections elsewhere are kept);
 * - a visual edit is a ProseMirror transaction on the view; the blocks it changed are written back as
 *   Markdown, the minimal difference against the text is applied in one transaction with this
 *   client's origin, and the view is then re-projected from the text the transaction left.
 *
 * Only the blocks an edit changed are written, so the text around them stays byte for byte. Undo and
 * redo of this client's edits go through a Yjs `UndoManager` tracking that origin; remote edits are
 * not undone.
 */
import {
	createAbsolutePositionFromRelativePosition,
	createRelativePositionFromTypeIndex,
	decodeRelativePosition,
	type Doc,
	encodeRelativePosition,
	type Node as SharedText,
	type UndoManager,
} from "@y/y";
import type { Node as ProseNode } from "@tiptap/pm/model";
import type { Plugin } from "@tiptap/pm/state";
import {
	EditorState,
	Selection,
	TextSelection,
	type Transaction,
} from "@tiptap/pm/state";
import { applyStructuredEdit, minimalPatch } from "#lib/syntax/edit.ts";
import { frontMatterEdit } from "#lib/syntax/frontmatter-edit.ts";
import { parse } from "#lib/syntax/parse.ts";
import { createSessionUndo } from "../undo.ts";
import {
	type AgendaLock,
	refusesAgendaChange,
	structureLocked,
} from "../agenda-lock.ts";
import { positionOf, textOffsetOf } from "../visual/positions.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { CORE_REGISTRY, visualSchemaFor } from "./schema.ts";
import {
	BLOCK_SEPARATOR,
	type Block,
	blocksOf,
	blocksText,
	changedRange,
	projectDocument,
} from "./projection.ts";

/** The name of the protocol text in the room: the text the visual and source editors share. */
export const SOURCE_TEXT_NAME = "source";

/** A visual edit, addressed by its top-level block and the offset inside its text. */
export type VisualOp =
	| {
			readonly kind: "insert";
			readonly block: number;
			readonly offset: number;
			readonly text: string;
	  }
	| {
			readonly kind: "delete";
			readonly block: number;
			readonly offset: number;
			readonly length: number;
	  }
	| { readonly kind: "level"; readonly block: number; readonly level: number }
	| { readonly kind: "split"; readonly block: number; readonly offset: number };

export class VisualBridge {
	private readonly text: SharedText;
	private readonly doc: Doc;
	private readonly origin: object;
	private readonly registry: SyntaxRegistry;
	private current: EditorState;
	private readonly listeners = new Set<() => void>();
	/** The undo stack of this client's edits, visual and source alike (the session's manager). */
	readonly undoManager: UndoManager;
	/** While set, no change of this client reaches the text (the collaborators' changes still arrive). */
	private readOnly = false;
	/** The agenda lock of this user: a change of a locked agenda's outline is refused (see `agenda-lock.ts`). */
	private agendaLock: AgendaLock | undefined;

	/**
	 * `undo` is the session's undo manager, which the source editor shares; without one the bridge
	 * makes its own over `origin`.
	 */
	constructor(
		doc: Doc,
		name: string,
		origin: object,
		registry: SyntaxRegistry = CORE_REGISTRY,
		undo?: UndoManager,
	) {
		this.doc = doc;
		this.text = doc.get(name) as SharedText;
		this.origin = origin;
		this.registry = registry;
		this.current = EditorState.create({
			doc: projectDocument(this.text.toString(), registry),
		});
		this.undoManager = undo ?? createSessionUndo(this.text, origin);
		this.text.observe(() => {
			this.refresh();
		});
	}

	/** The visual document. */
	get view(): ProseNode {
		return this.current.doc;
	}

	/** The visual editor state: the editor mounts it and dispatches its transactions to `dispatch`. */
	get state(): EditorState {
		return this.current;
	}

	/** Replaces the plugins of the editor state (the presence decorations, for one). */
	setPlugins(plugins: readonly Plugin[]): void {
		this.current = this.current.reconfigure({ plugins: [...plugins] });
		this.notify();
	}

	/** The text offset of a position of the visual document. */
	offsetAt(position: number): number {
		const text = this.text.toString();
		return textOffsetOf(
			this.current.doc,
			text,
			blocksOf(text, this.registry),
			position,
		);
	}

	/** The position of a text offset in the visual document. */
	positionAt(offset: number): number {
		const text = this.text.toString();
		return positionOf(
			this.current.doc,
			text,
			blocksOf(text, this.registry),
			offset,
		);
	}

	/** The text offset where the top-level block at `index` starts. */
	blockStart(index: number): number {
		const text = this.text.toString();
		// The caller addresses a block of the current view, which is the projection of this text.
		return (blocksOf(text, this.registry)[index] as Block).start;
	}

	/** A text offset as a Yjs relative position, encoded so that it survives the awareness state. */
	encodeCursor(offset: number): number[] {
		const relative = createRelativePositionFromTypeIndex(this.text, offset);
		return Array.from(encodeRelativePosition(relative));
	}

	/** The text offset of an encoded relative position, or undefined when it no longer exists. */
	decodeCursor(encoded: readonly number[]): number | undefined {
		const absolute = createAbsolutePositionFromRelativePosition(
			decodeRelativePosition(new Uint8Array(encoded)),
			this.doc,
		);
		return absolute === null ? undefined : absolute.index;
	}

	/** Calls `listener` after every change of the view, whatever its origin. Returns the unsubscribe. */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/**
	 * Applies a transaction of the visual editor. A change of the document is written to the text as
	 * the blocks it changed; the view is then taken from the text, and the selection of the
	 * transaction is kept when the view equals the transaction's document.
	 */
	dispatch(tr: Transaction): void {
		if (this.readOnly && tr.docChanged) return;
		if (!tr.docChanged) {
			this.current = this.current.apply(tr);
			this.notify();
			return;
		}
		this.write(this.current.doc, tr.doc);
		this.refresh();
		if (this.current.doc.eq(tr.doc)) {
			const selection = Selection.fromJSON(
				this.current.doc,
				tr.selection.toJSON(),
			);
			this.current = this.current.apply(
				this.current.tr.setSelection(selection),
			);
		}
		this.notify();
	}

	/** Tells the listeners that the view changed. */
	private notify(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}

	/** The Markdown text (what the source editor shows). */
	get source(): string {
		return this.text.toString();
	}

	/**
	 * Re-projects the view from the text, changing only the nodes that differ. Runs after every text
	 * change, whatever its origin.
	 */
	refresh(): void {
		const next = projectDocument(this.text.toString(), this.registry);
		const current = this.current.doc.content;
		const start = current.findDiffStart(next.content);
		if (start === null) {
			return;
		}
		// A difference starts the range, so the end is found as well.
		const ends = current.findDiffEnd(next.content) as { a: number; b: number };
		// Repeated content can make the two searches overlap: the end never lies before the start.
		const overlap = start - Math.min(ends.a, ends.b);
		const endA = ends.a + Math.max(overlap, 0);
		const endB = ends.b + Math.max(overlap, 0);
		const tr = this.current.tr.replace(start, endA, next.slice(start, endB));
		this.current = this.current.apply(tr);
		this.notify();
	}

	/** Applies a visual edit: the view changes, and the blocks it changed are written to the text. */
	applyVisual(op: VisualOp): void {
		const before = this.current.doc;
		const tr = this.current.tr;
		const blockStart = blockPosition(before, op.block);
		const contentStart = blockStart + 1;
		if (op.kind === "insert") {
			tr.insertText(op.text, contentStart + op.offset);
		} else if (op.kind === "delete") {
			tr.delete(contentStart + op.offset, contentStart + op.offset + op.length);
		} else if (op.kind === "level") {
			const type =
				before.child(op.block).type.name === "heading"
					? undefined
					: visualSchemaFor(this.registry).schema.nodes.heading;
			tr.setNodeMarkup(blockStart, type, { level: op.level });
		} else {
			tr.split(contentStart + op.offset);
		}
		this.write(before, tr.doc);
		this.refresh();
	}

	/** Undoes this client's last edit (visual or source). */
	/** Makes this client's changes refused (`readOnly`) or accepted again. */
	setReadOnly(readOnly: boolean): void {
		this.readOnly = readOnly;
	}

	/**
	 * Sets the agenda lock of this user. A change that would alter the agenda's headings or their order
	 * is then refused; the view is re-projected from the unchanged text.
	 */
	setAgendaLock(lock: AgendaLock | undefined): void {
		this.agendaLock = lock;
	}

	/** Whether a change that gives `next` for the text `from`-wise would be refused by the agenda lock. */
	private refusesText(
		from: number,
		deleteCount: number,
		insert: string,
	): boolean {
		const text = this.text.toString();
		const next = text.slice(0, from) + insert + text.slice(from + deleteCount);
		return refusesAgendaChange(this.agendaLock, text, next);
	}

	undo(): void {
		if (this.readOnly) return;
		this.undoManager.undo();
	}

	/** Redoes this client's last undone edit. */
	redo(): void {
		if (this.readOnly) return;
		this.undoManager.redo();
	}

	/** Inserts text into the source at a position, as the source editor does. */
	insertSource(position: number, text: string): void {
		if (this.refusesText(position, 0, text)) return;
		this.transact(() => {
			this.text.insert(position, text);
		});
	}

	/** Deletes a range of the source, as the source editor does. */
	deleteSource(position: number, length: number): void {
		if (this.refusesText(position, length, "")) return;
		this.transact(() => {
			this.text.delete(position, length);
		});
	}

	/**
	 * Replaces the Markdown of one top-level block. `change` gets the block's source and returns the
	 * new source, or undefined to leave the block as it is. Only the characters that differ are
	 * written, in one transaction.
	 */
	editBlock(
		index: number,
		change: (source: string) => string | undefined,
	): boolean {
		if (this.readOnly) return false;
		const old = this.text.toString();
		const block = blocksOf(old, this.registry)[index];
		if (block === undefined) {
			return false;
		}
		const source = old.slice(block.start, block.end);
		const next = change(source);
		if (next === undefined || next === source) {
			return false;
		}
		// The caret stays in its block, at the same offset: replacing the block's text would
		// otherwise move the selection to the next block.
		const doc = this.current.doc;
		const caretIndex = doc.resolve(this.current.selection.from).index(0);
		const caretOffset =
			this.current.selection.from - blockPosition(doc, caretIndex) - 1;
		this.apply(block.start, source, next);
		if (caretIndex === index) {
			this.placeCaret(index, caretOffset);
		}
		return true;
	}

	/** Puts the caret at an offset inside a top-level block of the current view, when there is one. */
	private placeCaret(index: number, offset: number): void {
		const doc = this.current.doc;
		if (index >= doc.childCount) {
			return;
		}
		const node = doc.child(index);
		const position =
			blockPosition(doc, index) +
			1 +
			Math.min(Math.max(offset, 0), node.content.size);
		this.current = this.current.apply(
			this.current.tr.setSelection(TextSelection.create(doc, position)),
		);
		this.notify();
	}

	/** Inserts a block before the block at `index`, or after the last block when there is none there. */
	insertBlock(index: number, source: string): void {
		const old = this.text.toString();
		const blocks = blocksOf(old, this.registry);
		const before = blocks[index];
		if (before !== undefined) {
			this.apply(before.start, "", `${source}${BLOCK_SEPARATOR}`);
			return;
		}
		const last = blocks[blocks.length - 1] as Block;
		this.apply(last.end, "", `${BLOCK_SEPARATOR}${source}`);
	}

	/**
	 * Moves the agenda item (the level-2 heading at `index` and everything up to the next one) one
	 * position up (`-1`) or down (`1`). Returns false when the item cannot move.
	 */
	moveAgendaItem(index: number, delta: -1 | 1): boolean {
		const at = agendaPositionOf(this.text.toString(), this.registry, index);
		return at === undefined ? false : this.moveAgendaItemTo(index, at + delta);
	}

	/**
	 * Moves the agenda item at block `index` to agenda position `to` (0 is the first item). The move
	 * goes through the structured-edit path, so the nesting rules are checked and the text around the
	 * items is kept. Returns false (and changes no text) when the move is not possible.
	 */
	moveAgendaItemTo(index: number, to: number): boolean {
		if (this.readOnly || structureLocked(this.agendaLock)) return false;
		const current = parse(this.text.toString(), this.registry.parseOptions);
		if (!agendaMove(current.children, index, to)) {
			return false;
		}
		applyStructuredEdit(
			this.text,
			(tree) => {
				agendaMove(tree.children, index, to);
				return tree;
			},
			this.origin,
			this.registry,
		);
		return true;
	}

	/**
	 * Writes one key of the front matter of the top-level node `index` (the protocol's own or a
	 * block's) through the structured-edit path, so the comments and the key order survive (ADR
	 * 0052). `expected` is the YAML source the form read: when the text holds other front matter by
	 * now, nothing is written. `undefined` removes the key.
	 */
	editFrontMatter(
		index: number,
		expected: string,
		key: string,
		value: unknown,
	): void {
		if (this.readOnly) return;
		applyStructuredEdit(
			this.text,
			frontMatterEdit(index, expected, key, value),
			this.origin,
			this.registry,
		);
	}

	/** Runs a change of the text in one transaction with this client's origin. */
	private transact(change: () => void): void {
		if (this.readOnly) return;
		this.doc.transact(change, this.origin);
	}

	/** Writes the blocks that differ between the view `before` and `after` as one text patch. */
	private write(before: ProseNode, after: ProseNode): void {
		if (before.eq(after)) {
			return;
		}
		const old = this.text.toString();
		const blocks = blocksOf(old, this.registry);
		const { first, oldEnd, newEnd } = changedRange(before, after);
		const replacement = blocksText(after, first, newEnd);
		if (oldEnd > first) {
			// Some old blocks change: the text they span is replaced by the blocks that replace them.
			const from = (blocks[first] as Block).start;
			const to = (blocks[oldEnd - 1] as Block).end;
			this.apply(from, old.slice(from, to), replacement);
		} else if (first < blocks.length) {
			// Blocks are inserted before an old block: they go in front of it, with a separator.
			const at = (blocks[first] as Block).start;
			this.apply(at, "", `${replacement}${BLOCK_SEPARATOR}`);
		} else {
			// Blocks are appended after the last old block.
			const at = (blocks[blocks.length - 1] as Block).end;
			this.apply(at, "", `${BLOCK_SEPARATOR}${replacement}`);
		}
	}

	/** Replaces `oldText` at `from` with `newText`, writing only the characters that differ. */
	private apply(from: number, oldText: string, newText: string): void {
		// Some visual changes leave the Markdown as it was: a space typed at the start of a heading's
		// text, where the marker's own spaces are not text. Nothing is written then, and the view is
		// re-projected from the unchanged text.
		const patch = minimalPatch(oldText, newText);
		if (patch === undefined) {
			return;
		}
		if (this.refusesText(from + patch.start, patch.deleteCount, patch.insert)) {
			return;
		}
		this.transact(() => {
			if (patch.deleteCount > 0) {
				this.text.delete(from + patch.start, patch.deleteCount);
			}
			if (patch.insert !== "") {
				this.text.insert(from + patch.start, patch.insert);
			}
		});
	}
}

/** The agenda position (0-based) of the level-2 heading at block `index`, or undefined for other blocks. */
function agendaPositionOf(
	text: string,
	registry: SyntaxRegistry,
	index: number,
): number | undefined {
	const starts = agendaStarts(parse(text, registry.parseOptions).children);
	const at = starts.indexOf(index);
	return at < 0 ? undefined : at;
}

/** The indices of the top-level nodes that start an agenda item (level-2 headings). */
function agendaStarts(children: readonly unknown[]): number[] {
	return (children as Array<{ type: string; depth?: number }>).flatMap(
		(node, position) =>
			node.type === "heading" && node.depth === 2 ? [position] : [],
	);
}

/**
 * Moves the agenda item at `index` to agenda position `to`, in place. An agenda item is the level-2
 * heading and everything up to the next one. Returns false (and changes nothing) when `index` is not
 * an agenda item or `to` is not another agenda position.
 */
function agendaMove(children: unknown[], index: number, to: number): boolean {
	const starts = agendaStarts(children);
	const from = starts.indexOf(index);
	if (from < 0 || to < 0 || to >= starts.length || to === from) {
		return false;
	}
	const ends = [...starts.slice(1), children.length];
	const items = starts.map((start, position) =>
		children.slice(start, ends[position]),
	);
	const [moved] = items.splice(from, 1);
	items.splice(to, 0, moved as unknown[]);
	const first = starts[0] as number;
	children.splice(first, children.length - first, ...items.flat());
	return true;
}

/** The position of a top-level block in the document. */
function blockPosition(doc: ProseNode, index: number): number {
	let position = 0;
	for (let i = 0; i < index; i += 1) {
		position += doc.child(i).nodeSize;
	}
	return position;
}
