/*
 * The agenda of a protocol's text: its level-2 headings with their public titles and anchors. The indexer
 * projects it into `agenda_item`; the pages name an item to plugins by the same anchor. Pure.
 */
import type { Root } from "mdast";
import { internalAnchor } from "./access.ts";
import {
	type Marked,
	outermostScopes,
	plainTextOf,
	publicTitleOf,
} from "./internal.ts";

/** One row of `agenda_item`. */
export type AgendaRow = {
	position: number;
	title: string;
	internal: boolean;
	internalTitle: string | null;
	anchor: string;
	startOffset: number;
};

const INTERNAL_LIKE = /^internal-\d+$/;

/** The anchor a heading gets from its title: lower case, runs of other characters as one hyphen. */
export function slugOf(title: string): string {
	const slug = title
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "");
	return slug === "" ? "item" : slug;
}

/**
 * The agenda of a marked tree: its level-2 headings. `title` is always safe to show a public reader:
 * for an internal item it is the public title of the scope the heading belongs to (empty without
 * one), and the heading's own text goes to `internalTitle`. Internal items are anchored
 * `internal-<n>` by the scope's ordinal, which is the anchor the public text carries; a scope that
 * holds several items gives the later ones numbers after the last scope's.
 */
export function agendaOf(tree: Root): AgendaRow[] {
	const scopes = outermostScopes(tree);
	const used = new Set<string>();
	let spare = scopes.length;
	const rows: AgendaRow[] = [];
	for (const node of tree.children as unknown as Marked[]) {
		if (node.type !== "heading" || node.depth !== 2) continue;
		const startOffset = node.position?.start.offset as number;
		const row = {
			position: rows.length,
			startOffset,
		};
		if (node.access !== "internal") {
			let anchor = slugOf(plainTextOf(node));
			const base = anchor;
			// A public anchor never looks like an internal one (`internal-<n>`), so the two cannot clash.
			for (let n = 2; used.has(anchor) || INTERNAL_LIKE.test(anchor); n += 1)
				anchor = `${base}-${n}`;
			used.add(anchor);
			rows.push({
				...row,
				title: plainTextOf(node).trim(),
				internal: false,
				internalTitle: null,
				anchor,
			});
			continue;
		}
		// An internal node always lies inside an outermost scope (the scopes are made of those nodes).
		const index = scopes.findIndex(
			(span) =>
				(span.first.position?.start.offset as number) <= startOffset &&
				startOffset < (span.last.position?.end.offset as number),
		);
		const span = scopes[index]!;
		let anchor = internalAnchor(index + 1);
		if (used.has(anchor)) {
			spare += 1;
			anchor = internalAnchor(spare);
		}
		used.add(anchor);
		rows.push({
			...row,
			title: publicTitleOf(span.first) ?? "",
			internal: true,
			internalTitle: plainTextOf(node).trim(),
			anchor,
		});
	}
	return rows;
}
