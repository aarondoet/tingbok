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
import type { Doc, Node as SharedText } from "@y/y";
import { UndoManager } from "@y/y";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { minimalPatch } from "#lib/syntax/edit.ts";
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
	private state: EditorState;
	/** The undo stack of this client's edits, visual and source alike. */
	readonly undoManager: UndoManager;

	constructor(
		doc: Doc,
		name: string,
		origin: object,
		registry: SyntaxRegistry = CORE_REGISTRY,
	) {
		this.doc = doc;
		this.text = doc.get(name) as SharedText;
		this.origin = origin;
		this.registry = registry;
		this.state = EditorState.create({
			doc: projectDocument(this.text.toString(), registry),
		});
		this.undoManager = new UndoManager(this.text, {
			trackedOrigins: new Set([origin]),
			captureTimeout: 0,
		});
		this.text.observe(() => {
			this.refresh();
		});
	}

	/** The visual document. */
	get view(): ProseNode {
		return this.state.doc;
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
		const current = this.state.doc.content;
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
		const tr = this.state.tr.replace(start, endA, next.slice(start, endB));
		this.state = this.state.apply(tr);
	}

	/** Applies a visual edit: the view changes, and the blocks it changed are written to the text. */
	applyVisual(op: VisualOp): void {
		const before = this.state.doc;
		const tr = this.state.tr;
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
	undo(): void {
		this.undoManager.undo();
	}

	/** Redoes this client's last undone edit. */
	redo(): void {
		this.undoManager.redo();
	}

	/** Inserts text into the source at a position, as the source editor does. */
	insertSource(position: number, text: string): void {
		this.transact(() => {
			this.text.insert(position, text);
		});
	}

	/** Deletes a range of the source, as the source editor does. */
	deleteSource(position: number, length: number): void {
		this.transact(() => {
			this.text.delete(position, length);
		});
	}

	/** Runs a change of the text in one transaction with this client's origin. */
	private transact(change: () => void): void {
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

/** The position of a top-level block in the document. */
function blockPosition(doc: ProseNode, index: number): number {
	let position = 0;
	for (let i = 0; i < index; i += 1) {
		position += doc.child(i).nodeSize;
	}
	return position;
}
