/*
 * The fold state of the public view (SPEC 7.4, "View as public"). The public view shows the redacted
 * text, whose offsets are not the offsets of the editing panes' text, so it keeps its own state: the
 * text offsets of the collapsed headings in the public text. A heading whose line no longer starts at
 * that offset (the text changed) is dropped, so an entry never lands on another heading.
 */
import { SvelteSet } from "svelte/reactivity";

export interface PublicFolds {
	/** The offsets of the collapsed headings in the public text. */
	readonly starts: ReadonlySet<number>;
	/** Toggles the heading that starts at `start`. */
	toggle(start: number): void;
	/** Collapses the headings that start at these offsets. */
	collapseAll(starts: readonly number[]): void;
	/** Expands every heading. */
	expandAll(): void;
	/** Keeps only the entries that still start a heading (`headingStarts`). */
	retain(headingStarts: readonly number[]): void;
}

export function createPublicFolds(): PublicFolds {
	const starts = new SvelteSet<number>();
	return {
		starts,
		toggle(start) {
			if (starts.has(start)) starts.delete(start);
			else starts.add(start);
		},
		collapseAll(all) {
			for (const start of all) starts.add(start);
		},
		expandAll() {
			starts.clear();
		},
		retain(headingStarts) {
			for (const start of [...starts]) {
				if (!headingStarts.includes(start)) starts.delete(start);
			}
		},
	};
}
