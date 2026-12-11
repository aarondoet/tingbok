/*
 * The fold model of the protocol pages (SPEC §7.7): which headings can be collapsed, which blocks a set
 * of collapsed headings hides, and what the summary of a collapsed heading says. The model works on the
 * block list of the projection (ADR 0048), so every pane derives the same hidden blocks and summary from
 * the same text.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import type { Block } from "./bridge/projection.ts";
import { langOf } from "./bridge/schema.ts";

/** The heading levels that can be collapsed: agenda items (level 2) and their subheadings (3 and 4). */
const FOLDABLE_MIN = 2;
const FOLDABLE_MAX = 4;

/** The status of a protocol that starts with its agenda items collapsed (SPEC §7.7). */
const PLANNED = "planned";

/** The level of a block when it is a heading, undefined for any other block. */
export function headingLevel(block: Block): number | undefined {
	return block.node.type.name === "heading"
		? Number(block.node.attrs.level)
		: undefined;
}

/** Whether a heading of this level can be collapsed. */
export function isFoldable(level: number | undefined): boolean {
	return level !== undefined && level >= FOLDABLE_MIN && level <= FOLDABLE_MAX;
}

/** The indices of the blocks that are foldable headings. */
export function foldableIndices(blocks: readonly Block[]): number[] {
	return blocks.flatMap((block, index) =>
		isFoldable(headingLevel(block)) ? [index] : [],
	);
}

/**
 * The index of the block where the section of the heading at `index` ends: the next heading of the same
 * or a higher level (a smaller level number), or the end of the document.
 */
export function sectionEnd(blocks: readonly Block[], index: number): number {
	const level = headingLevel(blocks[index] as Block) ?? 0;
	for (let next = index + 1; next < blocks.length; next += 1) {
		const nextLevel = headingLevel(blocks[next] as Block);
		if (nextLevel !== undefined && nextLevel <= level) {
			return next;
		}
	}
	return blocks.length;
}

/**
 * Which blocks are hidden: every block inside the section of a collapsed heading, subheadings included.
 * `collapsed` holds the indices of the collapsed headings; a collapsed heading that is itself hidden by a
 * collapsed ancestor keeps its own state and hides nothing new.
 */
export function hiddenBlocks(
	blocks: readonly Block[],
	collapsed: ReadonlySet<number>,
): boolean[] {
	const hidden = blocks.map(() => false);
	let until = 0;
	for (let index = 0; index < blocks.length; index += 1) {
		if (index < until) {
			hidden[index] = true;
		} else if (
			collapsed.has(index) &&
			isFoldable(headingLevel(blocks[index] as Block))
		) {
			until = Math.max(until, sectionEnd(blocks, index));
		}
	}
	return hidden;
}

/** What a collapsed heading's summary tells: the hidden content, counted. */
export interface FoldSummary {
	/** Headings inside the section, at any depth. */
	readonly subheadings: number;
	/** Lines of content inside the section: its non-blank lines that are not headings. */
	readonly lines: number;
	/** The registered block types inside the section, with how many of each, in document order. */
	readonly types: ReadonlyArray<{
		readonly lang: string;
		readonly count: number;
	}>;
	/** Whether the section holds internal parts. */
	readonly internal: boolean;
}

/**
 * The summary of the heading at `index`, derived from the parsed blocks of `text`. A heading whose
 * section is empty has the empty summary.
 */
export function summaryOf(
	text: string,
	blocks: readonly Block[],
	index: number,
): FoldSummary {
	const end = sectionEnd(blocks, index);
	const hidden = blocks.slice(index + 1, end);
	const types = new Map<string, number>();
	let subheadings = 0;
	let internal = false;
	for (const block of hidden) {
		if (headingLevel(block) !== undefined) {
			subheadings += 1;
		}
		const lang = langOf(block.node.type.name);
		if (lang !== undefined) {
			types.set(lang, (types.get(lang) ?? 0) + 1);
		}
		if (block.node.attrs.internal === true || block.node.attrs.own === true) {
			internal = true;
		}
	}
	// The lines of content: the non-blank lines of the hidden blocks that are not headings, so a
	// subheading is counted once, as a subheading.
	const lines = hidden
		.filter((block) => headingLevel(block) === undefined)
		.reduce(
			(count, block) =>
				count +
				text
					.slice(block.start, block.end)
					.split("\n")
					.filter((line) => line.trim() !== "").length,
			0,
		);
	return {
		subheadings,
		lines,
		types: [...types].map(([lang, count]) => ({ lang, count })),
		internal,
	};
}

/**
 * The indices of the agenda items (level-2 headings) that start collapsed for a protocol with this
 * status. Only a `planned` protocol starts collapsed; every other status starts expanded. Subheadings
 * always start expanded, so expanding an agenda item shows its whole content.
 */
export function startCollapsed(
	status: string,
	blocks: readonly Block[],
): number[] {
	if (status !== PLANNED) {
		return [];
	}
	return blocks.flatMap((block, index) =>
		headingLevel(block) === 2 ? [index] : [],
	);
}

/**
 * The index of the visible collapsed heading whose section holds the block at `index`, or undefined when
 * no collapsed heading hides it. The caret moves to that heading when its section collapses (SPEC §7.7).
 * Visible collapsed sections are disjoint, so there is at most one.
 */
export function visibleOwner(
	blocks: readonly Block[],
	hidden: readonly boolean[],
	collapsed: ReadonlySet<number>,
	index: number,
): number | undefined {
	for (const owner of collapsed) {
		if (
			owner < index &&
			index < sectionEnd(blocks, owner) &&
			!hidden[owner] &&
			isFoldable(headingLevel(blocks[owner] as Block))
		) {
			return owner;
		}
	}
	return undefined;
}

/** The blocks of a text in fold terms: the collapsed foldable headings among them, and the hidden ones. */
export function foldedBlocks(
	blocks: readonly Block[],
	collapsedStarts: readonly number[],
): {
	readonly collapsed: ReadonlySet<number>;
	readonly hidden: readonly boolean[];
} {
	const starts = new Set(collapsedStarts);
	const collapsed = new Set(
		blocks.flatMap((block, index) =>
			starts.has(block.start) && isFoldable(headingLevel(block)) ? [index] : [],
		),
	);
	return { collapsed, hidden: hiddenBlocks(blocks, collapsed) };
}
