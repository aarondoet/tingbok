/*
 * The outline of a protocol's text for the read-only view (P6-4): the sections as `<details>` trees.
 * Agenda items (level 2) and their subheadings (levels 3 and 4) are sections; a heading of another level
 * is shown as a heading, and the other blocks as their rendered HTML. The text comes from
 * `readProtocolText` and its blocks from the preview parser, so the view shows what the editors show.
 */
import type { PreviewBlock } from "#lib/editor/preview/render.ts";

/** The heading levels of the sections, the same as the editors' folds (SPEC 7.7). */
const SECTION_MIN = 2;
const SECTION_MAX = 4;

export type OutlineItem =
	| { kind: "html"; html: string }
	| { kind: "source"; source: string }
	| { kind: "heading"; level: number; title: string }
	| {
			kind: "section";
			level: number;
			title: string;
			/** Whether the section starts expanded: agenda items of a planned protocol do not. */
			open: boolean;
			items: OutlineItem[];
	  };

/** The shape of the blocks the outline reads; the HTML of a node block is supplied by the caller. */
export type OutlineInput = {
	/** The preview blocks of the text, in order. */
	blocks: readonly PreviewBlock[];
	/** The HTML of a block of HTML nodes. */
	html(nodes: Extract<PreviewBlock, { kind: "html" }>["nodes"]): string;
	/** Whether the protocol is planned: its agenda items then start collapsed. */
	planned: boolean;
};

/** Builds the outline: sections nest by level, and a heading closes the sections of its own level or deeper. */
export function outlineOf({
	blocks,
	html,
	planned,
}: OutlineInput): OutlineItem[] {
	const root: OutlineItem[] = [];
	const stack: Extract<OutlineItem, { kind: "section" }>[] = [];
	const current = (): OutlineItem[] => stack.at(-1)?.items ?? root;
	for (const block of blocks) {
		if (block.kind === "hidden") continue;
		if (block.kind === "heading") {
			const foldable = block.level >= SECTION_MIN && block.level <= SECTION_MAX;
			if (!foldable) {
				current().push({
					kind: "heading",
					level: block.level,
					title: block.title,
				});
				continue;
			}
			while (stack.length > 0 && stack.at(-1)!.level >= block.level)
				stack.pop();
			const section: Extract<OutlineItem, { kind: "section" }> = {
				kind: "section",
				level: block.level,
				title: block.title,
				open: !(planned && block.level === SECTION_MIN),
				items: [],
			};
			current().push(section);
			stack.push(section);
			continue;
		}
		if (block.kind === "html") {
			current().push({ kind: "html", html: html(block.nodes) });
			continue;
		}
		current().push({ kind: "source", source: block.source });
	}
	return root;
}
