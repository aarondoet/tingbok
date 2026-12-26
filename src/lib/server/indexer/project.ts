/*
 * What the indexer projects from a protocol's text (P6-5): the schedule from the front matter, whether
 * the text has an internal part, the agenda, and the tree that the plugins' index handlers see. Pure:
 * it reads a parse and returns values, so the same text always gives the same projection.
 */
import type { SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import { parse as parseYaml } from "yaml";
import { agendaOf, type AgendaRow } from "#lib/syntax/agenda.ts";
import { hasInternal } from "#lib/syntax/internal.ts";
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

export type Projection = Schedule & {
	hasInternal: boolean;
	agenda: AgendaRow[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/;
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
	const first = tree.children[0] as { type: string; value: string } | undefined;
	if (first?.type !== "yaml") return {};
	const data = attempt(() => parseYaml(first.value) as unknown);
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
