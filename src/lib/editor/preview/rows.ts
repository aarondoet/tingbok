/*
 * The rows the preview shows (SPEC 7.4, 7.7): the preview blocks of a text, with the folding of its
 * headings applied. A block inside a collapsed section is hidden; a collapsed heading keeps its summary.
 * "View as public" shows the redacted text (`redactInternal`), so its blocks and folds are its own.
 *
 * Pure: no I/O, no globals.
 */
import { blocksOf } from "#lib/editor/bridge/projection.ts";
import {
	hiddenBlocks,
	isFoldable,
	summaryOf,
	type FoldSummary,
} from "#lib/editor/fold-model.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import type { Display } from "./display.ts";
import { previewBlocks, type PreviewBlock } from "./render.ts";

/** One block of the preview, with its folding. */
export interface PreviewRow {
	/** The block's index in the preview (and in the projection the folds are computed on). */
	readonly index: number;
	readonly block: PreviewBlock;
	/** Whether the block is hidden by a collapsed heading above it. */
	readonly hidden: boolean;
	/** Whether the block is a heading that can be collapsed (agenda item or subheading). */
	readonly foldable: boolean;
	/** Whether the block is a foldable heading that is collapsed. */
	readonly collapsed: boolean;
	/** The summary of a collapsed heading; undefined for every other row. */
	readonly summary: FoldSummary | undefined;
}

/**
 * The text the preview shows: the text itself, or its public version for "View as public".
 */
export function shownText(text: string, publicView: boolean): string {
	return publicView ? redactInternal(text) : text;
}

/**
 * The rows of the preview. `collapsed` holds the indices of the collapsed headings in the shown text
 * (the editing panes' fold state converted to indices, or the public view's own state). `display` prepares
 * the blocks for the reader.
 */
export function previewRows(
	text: string,
	registry: SyntaxRegistry,
	collapsed: ReadonlySet<number>,
	display?: Display,
): PreviewRow[] {
	const blocks = previewBlocks(text, registry.parseOptions, display);
	const projected = blocksOf(text, registry);
	const hidden = hiddenBlocks(projected, collapsed);
	return blocks.map((block, index) => {
		const foldable = block.kind === "heading" && isFoldable(block.level);
		const isCollapsed = foldable && collapsed.has(index);
		return {
			index,
			block,
			hidden: hidden[index] === true,
			foldable,
			collapsed: isCollapsed,
			summary: isCollapsed ? summaryOf(text, projected, index) : undefined,
		};
	});
}

/**
 * The indices of the collapsed headings among the preview blocks, for the editing panes' fold store:
 * `collapsedStarts` are the text offsets of the collapsed heading lines.
 */
export function collapsedIndices(
	text: string,
	registry: SyntaxRegistry,
	collapsedStarts: readonly number[],
): Set<number> {
	const starts = new Set(collapsedStarts);
	const indices = new Set<number>();
	previewBlocks(text, registry.parseOptions).forEach((block, index) => {
		if (block.kind === "heading" && starts.has(block.start)) indices.add(index);
	});
	return indices;
}

/** The text offsets of the headings that can be collapsed (agenda items and subheadings). */
export function foldableStarts(
	text: string,
	registry: SyntaxRegistry,
): number[] {
	return previewBlocks(text, registry.parseOptions).flatMap((block) =>
		block.kind === "heading" && isFoldable(block.level) ? [block.start] : [],
	);
}
