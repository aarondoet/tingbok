/*
 * What the indexer projects from a protocol's text (P6-5): the schedule from the front matter, whether
 * the text has an internal part, the agenda, and the tree that the plugins' index handlers see. Pure:
 * it reads a parse and returns values, so the same text always gives the same projection.
 */
import type { SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import { parse as parseYaml } from "yaml";
import { internalAnchor } from "#lib/syntax/access.ts";
import {
	hasInternal,
	type Marked,
	outermostScopes,
	plainTextOf,
	publicTitleOf,
} from "#lib/syntax/internal.ts";
import {
	type NestingNode,
	type NestingRegistry,
	nestingViolations,
} from "#lib/syntax/nesting.ts";
import { Temporal } from "#lib/time/temporal.ts";

/** The meeting's wall-clock start and end from the front matter. */
export type Schedule = {
	startsAtLocal: Temporal.PlainDateTime | null;
	endsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
};

/** One row of `agenda_item`. */
export type AgendaRow = {
	position: number;
	title: string;
	internal: boolean;
	internalTitle: string | null;
	anchor: string;
	startOffset: number;
};

export type Projection = Schedule & {
	hasInternal: boolean;
	agenda: AgendaRow[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/;
const INTERNAL_LIKE = /^internal-\d+$/;
const TIME = /^\d{2}:\d{2}$/;

/** A temporal parse that answers `null` for text that does not name a real date or time. */
function attempt<T>(parse: () => T): T | null {
	try {
		return parse();
	} catch {
		return null;
	}
}

/** The front-matter data of a tree: its leading YAML node, or nothing when it is absent or malformed. */
function frontMatterData(tree: Root): Record<string, unknown> {
	const first = tree.children[0] as
		{ type: string; value?: string } | undefined;
	if (first?.type !== "yaml") return {};
	const data = attempt(() => parseYaml(first.value ?? "") as unknown);
	return typeof data === "object" && data !== null && !Array.isArray(data)
		? (data as Record<string, unknown>)
		: {};
}

/** The schedule the front matter states; a date or time that is not valid counts as absent. */
export function scheduleOf(tree: Root): Schedule {
	const { date, end } = frontMatterData(tree);
	const none: Schedule = {
		startsAtLocal: null,
		endsAtLocal: null,
		dateOnly: false,
	};
	if (typeof date !== "string") return none;
	let start: Temporal.PlainDateTime | null = null;
	let dateOnly = false;
	if (DATE.test(date)) {
		start = attempt(() => Temporal.PlainDate.from(date).toPlainDateTime());
		dateOnly = true;
	} else if (DATE_TIME.test(date)) {
		start = attempt(() => Temporal.PlainDateTime.from(date.replace(" ", "T")));
	}
	if (start === null) return none;
	let endsAtLocal: Temporal.PlainDateTime | null = null;
	if (typeof end === "string") {
		if (DATE.test(end)) {
			endsAtLocal = attempt(() =>
				Temporal.PlainDate.from(end).toPlainDateTime(),
			);
		} else if (DATE_TIME.test(end)) {
			endsAtLocal = attempt(() =>
				Temporal.PlainDateTime.from(end.replace(" ", "T")),
			);
		} else if (TIME.test(end)) {
			const time = start;
			endsAtLocal = attempt(() =>
				time.toPlainDate().toPlainDateTime(Temporal.PlainTime.from(end)),
			);
		}
	}
	return { startsAtLocal: start, endsAtLocal, dateOnly };
}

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

/** The projection of a parsed text. */
export function projectTree(tree: Root): Projection {
	return {
		...scheduleOf(tree),
		hasInternal: hasInternal(tree),
		agenda: agendaOf(tree),
	};
}

/**
 * The tree a plugin's `index` handler gets: without the nodes that the nesting rules forbid where they
 * stand, and without what they contain. Such a node is a lint error, and it must project nothing.
 * The given tree is not changed.
 */
export function indexableTree(
	tree: Root,
	registry: NestingRegistry,
): SyntaxRoot {
	const forbidden = new Set<object>(
		nestingViolations(tree.children as unknown as NestingNode[], registry).map(
			(violation) => violation.node,
		),
	);
	const copy = (nodes: readonly unknown[]): SyntaxNode[] =>
		(nodes as SyntaxNode[])
			.filter((node) => !forbidden.has(node))
			.map((node) =>
				node.children === undefined
					? node
					: { ...node, children: copy(node.children) },
			);
	return { type: "root", access: "public", children: copy(tree.children) };
}
