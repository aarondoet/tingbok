/*
 * Nesting rules: which custom nodes (block types, the `internal` scope and the task
 * lines of a plugin) may stand inside which others. Plain Markdown containers never restrict.
 *
 * The registry builds the effective matrix once, at load: a pair is allowed when one side allows
 * it and neither side denies it; deny wins over allow, and the default is "not allowed". A pair that
 * one side allows and the other denies is recorded as a conflict. Rules naming kinds that are not
 * registered (a disabled plugin) match nothing, so optional pairings simply never apply.
 *
 * A node's kinds are read from the tree: a block of a registered type, an `internal` fence, a
 * flagged heading or list item (an internal scope that covers the siblings after a heading), and a
 * task line of the plugin that owns task lines. Every custom ancestor counts, at any depth.
 *
 * An internal scope inside another internal scope is exempt: it is a redundant marker
 * (`core/redundant-internal`, info), not a nested part.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { NestingRules, NodeKind } from "@tingbok/plugin-sdk";
import type { Registration } from "./registry.ts";
import {
	headingScopeEnd,
	INTERNAL_LANG,
	type Marked,
	startsScope,
} from "./internal.ts";

/** The kind of the `internal` scope, registered by core. */
export const CORE_INTERNAL_KIND: NodeKind = "core/internal";

/** The wildcard that matches any kind in a rule list. */
const ANY: NodeKind = "*";

/** A kind with the rules it declares (one per contribution that has this kind). */
export interface NestingEntry {
	readonly kind: NodeKind;
	readonly rules: NestingRules;
}

/** The effective matrix: which pairs are allowed, and the conflicts found while building it. */
export interface NestingMatrix {
	/** Whether a node of kind `inner` may stand inside a node of kind `outer`. */
	allows(inner: NodeKind, outer: NodeKind): boolean;
	/** Pairs that one side allows and the other denies; deny wins. Empty when there are none. */
	readonly conflicts: readonly string[];
}

/** What the tree walk takes from the registry. */
export interface NestingRegistry {
	readonly nesting: NestingMatrix;
	/** The registration of the block type a `lang` or an alias names. */
	blockFor(name: string): Registration | undefined;
	/** The plugin that owns task lines: its task lines have its kind. */
	readonly taskLineOwner?: Registration;
}

/** The kind of a registration: `<pluginId>/<lang>`, or none without a block type. */
export function kindOf(registration: Registration): NodeKind | undefined {
	const lang = registration.contribution.lang;
	return lang === undefined ? undefined : `${registration.pluginId}/${lang}`;
}

/** Whether a rule list names this kind, directly or through the wildcard. */
function listed(
	list: readonly NodeKind[] | undefined,
	kind: NodeKind,
): boolean {
	return list !== undefined && (list.includes(kind) || list.includes(ANY));
}

/** Concatenates the lists of several rule sets, side by side. */
function mergeLists(
	lists: readonly (readonly NodeKind[] | undefined)[],
): NodeKind[] {
	return lists.flatMap((list) => list ?? []);
}

/** Merges the rules of two contributions that share a kind. */
function mergeRules(a: NestingRules, b: NestingRules): NestingRules {
	return {
		inside: {
			allow: mergeLists([a.inside?.allow, b.inside?.allow]),
			deny: mergeLists([a.inside?.deny, b.inside?.deny]),
		},
		contains: {
			allow: mergeLists([a.contains?.allow, b.contains?.allow]),
			deny: mergeLists([a.contains?.deny, b.contains?.deny]),
		},
	};
}

/** The key of a pair in the matrix. A NUL cannot occur in a kind. */
function pairKey(inner: NodeKind, outer: NodeKind): string {
	return `${inner}\u0000${outer}`;
}

/**
 * Builds the effective matrix over the given kinds. Every pair of kinds is evaluated, so a rule
 * naming a kind that is not in `entries` never matches anything.
 */
export function buildNestingMatrix(
	entries: readonly NestingEntry[],
): NestingMatrix {
	const byKind = new Map<NodeKind, NestingRules>();
	for (const { kind, rules } of entries) {
		const held = byKind.get(kind);
		byKind.set(kind, held === undefined ? rules : mergeRules(held, rules));
	}
	const allowed = new Set<string>();
	const conflicts: string[] = [];
	for (const [inner, innerRules] of byKind) {
		for (const [outer, outerRules] of byKind) {
			const yes =
				listed(innerRules.inside?.allow, outer) ||
				listed(outerRules.contains?.allow, inner);
			const no =
				listed(innerRules.inside?.deny, outer) ||
				listed(outerRules.contains?.deny, inner);
			if (yes && no) {
				conflicts.push(
					`${inner} inside ${outer}: allowed and denied; deny wins`,
				);
			}
			if (yes && !no) {
				allowed.add(pairKey(inner, outer));
			}
		}
	}
	return {
		allows: (inner, outer) => allowed.has(pairKey(inner, outer)),
		conflicts,
	};
}

/** Whether a pair is exempt from the rules: an internal scope in an internal scope is redundant. */
export function isNestingExempt(inner: NodeKind, outer: NodeKind): boolean {
	return inner === CORE_INTERNAL_KIND && outer === CORE_INTERNAL_KIND;
}

/** Whether `inner` inside `outer` is a violation: not exempt, and not allowed by the matrix. */
export function isForbidden(
	matrix: NestingMatrix,
	inner: NodeKind,
	outer: NodeKind,
): boolean {
	return !isNestingExempt(inner, outer) && !matrix.allows(inner, outer);
}

/** A tree node as the walk reads it: its type, its children and the fields that give it a kind. */
export interface NestingNode {
	readonly type: string;
	readonly lang?: unknown;
	readonly status?: unknown;
	readonly children?: readonly NestingNode[];
	readonly [key: string]: unknown;
}

/** The kinds a node has itself (not counting its ancestors). */
export function kindsOfNode(
	node: NestingNode,
	registry: NestingRegistry,
): NodeKind[] {
	const kinds: NodeKind[] = [];
	if (node.type === "block") {
		const registration = registry.blockFor(String(node.lang));
		const kind = registration === undefined ? undefined : kindOf(registration);
		if (kind !== undefined) {
			kinds.push(kind);
		}
	} else if (node.type === "code" && node.lang === INTERNAL_LANG) {
		kinds.push(CORE_INTERNAL_KIND);
	}
	if (
		(node.type === "heading" || node.type === "listItem") &&
		startsScope(node as Marked)
	) {
		kinds.push(CORE_INTERNAL_KIND);
	}
	if (
		node.type === "listItem" &&
		typeof node.status === "string" &&
		registry.taskLineOwner !== undefined
	) {
		const kind = kindOf(registry.taskLineOwner);
		if (kind !== undefined) {
			kinds.push(kind);
		}
	}
	return kinds;
}

/** A node that the rules forbid where it stands: its kind, and the nearest forbidden ancestor's kind. */
export interface NestingViolation {
	readonly node: NestingNode;
	readonly inner: NodeKind;
	readonly outer: NodeKind;
}

/**
 * Every violation among the given nodes and their descendants, in document order. A node is
 * reported once per kind it has, against the nearest ancestor kind that forbids it.
 */
export function nestingViolations(
	nodes: readonly NestingNode[],
	registry: NestingRegistry,
): NestingViolation[] {
	const out: NestingViolation[] = [];
	visitSiblings(nodes, [], registry, out);
	return out;
}

/** Visits siblings with the custom kinds of their ancestors (outermost first). */
function visitSiblings(
	siblings: readonly NestingNode[],
	ancestors: readonly NodeKind[],
	registry: NestingRegistry,
	out: NestingViolation[],
): void {
	for (let index = 0; index < siblings.length; index++) {
		const node = siblings[index] as NestingNode;
		const kinds = kindsOfNode(node, registry);
		for (const inner of kinds) {
			const outer = ancestors.findLast((kind) =>
				isForbidden(registry.nesting, inner, kind),
			);
			if (outer !== undefined) {
				out.push({ node, inner, outer });
			}
		}
		const below = [...ancestors, ...kinds];
		visitSiblings(node.children ?? [], below, registry, out);
		if (node.type === "heading" && startsScope(node as Marked)) {
			// A flagged heading covers the siblings after it, up to the next heading of its level.
			const end = headingScopeEnd(siblings as readonly Marked[], index);
			visitSiblings(
				siblings.slice(index + 1, end),
				[...ancestors, CORE_INTERNAL_KIND],
				registry,
				out,
			);
			index = end - 1;
		}
	}
}

/** The result of asking whether a node may be inserted at a point. */
export type InsertCheck =
	| { readonly allowed: true }
	| { readonly allowed: false; readonly outer: NodeKind };

/**
 * Whether a node of `kind` may be inserted where the given custom kinds enclose the insertion point
 * (the editors disable the insert command and say why when it may not).
 */
export function insertCheck(
	matrix: NestingMatrix,
	ancestors: readonly NodeKind[],
	kind: NodeKind,
): InsertCheck {
	const outer = ancestors.findLast((ancestor) =>
		isForbidden(matrix, kind, ancestor),
	);
	return outer === undefined ? { allowed: true } : { allowed: false, outer };
}

/** A structured edit that would create a nesting violation the text did not have. */
export class NestingRefusedError extends Error {
	readonly inner: NodeKind;
	readonly outer: NodeKind;

	constructor(inner: NodeKind, outer: NodeKind) {
		super(`${inner} may not be inside ${outer}`);
		this.name = "NestingRefusedError";
		this.inner = inner;
		this.outer = outer;
	}
}

/**
 * The first violation of `after` whose kind pair occurs more often there than in `before`, or
 * `undefined`. Violations the text already had do not refuse an edit that leaves them as they are.
 */
export function newViolation(
	before: readonly NestingViolation[],
	after: readonly NestingViolation[],
): { inner: NodeKind; outer: NodeKind } | undefined {
	const counts = new Map<string, number>();
	for (const violation of before) {
		const key = pairKey(violation.inner, violation.outer);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const violation of after) {
		const key = pairKey(violation.inner, violation.outer);
		const left = counts.get(key) ?? 0;
		if (left === 0) {
			return { inner: violation.inner, outer: violation.outer };
		}
		counts.set(key, left - 1);
	}
	return undefined;
}
