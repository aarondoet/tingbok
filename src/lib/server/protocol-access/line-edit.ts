/*
 * Turns a protocol's text into another one by replacing only the lines that differ, so the authorship of the other
 * lines stays and an open editor keeps its place. Used by a restore and by a plugin's `ctx.protocols.edit`.
 */
import type * as Y from "@y/y";
import { diffLines } from "diff";

export function replaceLines(text: Y.Node, after: string): void {
	// A protocol's text always belongs to its document.
	(text.doc as Y.Doc).transact(() => {
		// Edits from the end, so the offsets of the earlier ones stay valid.
		const edits: { at: number; remove: number; insert: string }[] = [];
		let offset = 0;
		for (const part of diffLines(text.toString(), after)) {
			if (part.added) {
				edits.push({ at: offset, remove: 0, insert: part.value });
			} else if (part.removed) {
				edits.push({ at: offset, remove: part.value.length, insert: "" });
				offset += part.value.length;
			} else {
				offset += part.value.length;
			}
		}
		for (const edit of edits.reverse()) {
			if (edit.remove > 0) text.delete(edit.at, edit.remove);
			if (edit.insert) text.insert(edit.at, edit.insert);
		}
	});
}
