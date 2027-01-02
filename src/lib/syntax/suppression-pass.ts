/*
 * The suppression pass: the last step of lint. It matches the suppressions that the parser reads
 * (suppression.ts) with the diagnostics of one run, marks the suppressed diagnostics, and reports the
 * suppressions that are malformed, name an unknown or a critical rule, match nothing, or suppress an
 * error without a reason. It stores nothing: the result is computed from the text each time.
 *
 * A suppression covers a diagnostic by its scope: an instance comment by the line the diagnostic's
 * anchor starts on, a heading or list item by the range it covers, a block by its whole range. A
 * diagnostic inside a raw-text body is reached through a block key only. When several effective
 * suppressions match one diagnostic, the most specific one is recorded: the instance, then the
 * innermost heading or item, then the block. Every matching rule ID counts as used.
 *
 * The pass's own diagnostics are not matched, and a critical diagnostic is never suppressed. Those
 * diagnostics take the position of their suppression line.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Root } from "mdast";
import {
	type Diagnostic,
	type DiagnosticLevel,
	type RuleId,
	parseRuleId,
} from "./diagnostics.ts";
import { type Marked, headingScopeEnd } from "./internal.ts";
import { type CoreRule, coreRule } from "./rules.ts";
import { readSuppressions, type SuppressionRecord } from "./suppression.ts";
import { type Loose } from "./suppression-comment.ts";

/** A rule that a suppression may name: its ID, its aliases, its level and whether it takes instances. */
export interface RuleDeclaration {
	readonly id: string;
	readonly level: DiagnosticLevel;
	readonly aliases?: readonly string[];
	readonly instances?: "static" | "dynamic";
}

/** A rule as the index holds it, under its ID or one of its aliases. */
interface KnownRule {
	readonly id: string;
	readonly level: DiagnosticLevel;
	readonly dynamic: boolean;
}

/** The rules that suppressions may name, by ID or alias (without an instance part). */
export type RuleIndex = ReadonlyMap<string, KnownRule>;

/** The scope a suppression records on the diagnostics it suppresses. */
type Scope = NonNullable<Diagnostic["suppression"]>["scope"];

/** A half-open range of offsets into the text. */
interface Range {
	readonly start: number;
	readonly end: number;
}

/** What the pass reads besides the diagnostics: the tree they came from, its text and the rules. */
export interface SuppressionInput {
	readonly document: Root;
	readonly text: string;
	readonly rules: RuleIndex;
}

/** One rule of one valid suppression, with the scope it covers. */
interface Claim {
	readonly record: SuppressionRecord;
	/** The canonical rule ID, with its instance part when it has one. */
	readonly ruleId: string;
	readonly level: DiagnosticLevel;
	readonly reason?: string;
	readonly scope: Scope;
	/** The range the suppression covers, or undefined for an instance comment (matched by line). */
	readonly range: Range | undefined;
	matched: number;
	needsReason: boolean;
}

/** The ranges of the scopes and blocks of a tree, and the raw-text bodies of its blocks. */
interface Layout {
	readonly ranges: Map<Loose, Range>;
	readonly raw: Range[];
}

/**
 * The rules that suppressions may name: core's catalogue, the rules of the enabled plugins and those
 * of the bundled plugins (disabled ones included, so their suppressions are unused rather than
 * unknown). When two declarations share a name, the first one holds.
 */
export function buildRuleIndex(
	declarations: readonly RuleDeclaration[],
): RuleIndex {
	const index = new Map<string, KnownRule>();
	for (const declaration of declarations) {
		const known: KnownRule = {
			id: declaration.id,
			level: declaration.level,
			dynamic: declaration.instances === "dynamic",
		};
		for (const name of [declaration.id, ...(declaration.aliases ?? [])]) {
			if (!index.has(name)) {
				index.set(name, known);
			}
		}
	}
	return index;
}

/** The canonical rule ID and level that a rule ID of a suppression names, or undefined when none does. */
function resolve(
	rules: RuleIndex,
	rule: string,
): { readonly ruleId: string; readonly level: DiagnosticLevel } | undefined {
	// The readers accept only rule IDs that parse, so the parse always succeeds.
	const parsed = parseRuleId(rule) as RuleId;
	const known = rules.get(parsed.base);
	if (known === undefined) {
		return undefined;
	}
	if (parsed.instance !== undefined && !known.dynamic) {
		return undefined;
	}
	const ruleId =
		parsed.instance === undefined ? known.id : `${known.id}:${parsed.instance}`;
	return { ruleId, level: known.level };
}

/** The start and end offsets of a node. Every node of a parse has a position. */
function spanOf(node: Loose): Range {
	const { start, end } = node.position as NonNullable<Loose["position"]>;
	return { start: start.offset as number, end: end.offset as number };
}

/**
 * Places the scopes and blocks below `nodes`. A heading covers its siblings up to the next heading of
 * the same or a higher level, or to the end of its parent; a list item and a block cover their node.
 */
function place(nodes: readonly Loose[], parentEnd: number, out: Layout): void {
	nodes.forEach((node, index) => {
		const span = spanOf(node);
		if (node.type === "heading") {
			const next = headingScopeEnd(nodes as unknown as Marked[], index);
			const end =
				next === nodes.length ? parentEnd : spanOf(nodes[next] as Loose).start;
			out.ranges.set(node, { start: span.start, end });
		} else if (node.type === "listItem" || node.type === "block") {
			out.ranges.set(node, span);
		}
		const body = node.body;
		if (node.type === "block" && typeof body === "string") {
			const bodyStart = node.bodyOffset as number;
			out.raw.push({ start: bodyStart, end: bodyStart + body.length });
		}
		place(node.children ?? [], span.end, out);
	});
}

/** The layout of a tree whose text has `length` characters. */
function layoutOf(document: Root, length: number): Layout {
	const out: Layout = { ranges: new Map(), raw: [] };
	place(document.children as unknown as Loose[], length, out);
	return out;
}

/** The offset of the first character of every line of the text. */
function lineStarts(text: string): number[] {
	const starts = [0];
	for (let at = 0; at < text.length; at++) {
		if (text.charCodeAt(at) === 10) {
			starts.push(at + 1);
		}
	}
	return starts;
}

/** The anchor of a whole line of the text. */
function lineAnchor(
	starts: readonly number[],
	text: string,
	line: number,
): Diagnostic["anchor"] {
	const start = starts[line - 1] as number;
	const end = line < starts.length ? (starts[line] as number) - 1 : text.length;
	return {
		startLine: line,
		endLine: line,
		offsets: { start, end },
	};
}

/** What the pass needs to anchor its own diagnostics. */
interface Anchors {
	readonly starts: readonly number[];
	readonly text: string;
}

/** A diagnostic of the pass, on a line, with its catalogue level and message. */
function passDiagnostic(
	anchors: Anchors,
	line: number,
	ruleId: string,
	inputs: Record<string, unknown> = {},
): Diagnostic {
	const rule = coreRule(ruleId) as CoreRule;
	return {
		ruleId,
		level: rule.level,
		anchor: lineAnchor(anchors.starts, anchors.text, line),
		message: { key: rule.message, inputs },
	};
}

/** The scope that a suppression records: an instance comment, a block key, or a heading or item. */
function scopeOf(record: SuppressionRecord): Scope {
	if (record.form === "instance") {
		return "instance";
	}
	if (record.form === "key") {
		return "block";
	}
	const node = record.node;
	return node.type === "heading" && node.depth === 2 ? "agenda-item" : "node";
}

/**
 * The claims of the valid suppressions, one per rule ID. A malformed suppression, an unknown rule and
 * a critical rule are reported here and make no claim.
 */
function claimsOf(
	records: readonly SuppressionRecord[],
	rules: RuleIndex,
	layout: Layout,
	anchors: Anchors,
	out: Diagnostic[],
): Claim[] {
	const claims: Claim[] = [];
	for (const record of records) {
		if (!record.read.ok) {
			out.push(
				passDiagnostic(anchors, record.line, "core/malformed-suppression"),
			);
			continue;
		}
		for (const item of record.read.items) {
			const named = resolve(rules, item.rule);
			if (named === undefined) {
				out.push(
					passDiagnostic(anchors, record.line, "core/unknown-rule-id", {
						ruleId: item.rule,
					}),
				);
			} else if (named.level === "critical") {
				out.push(passDiagnostic(anchors, record.line, "core/unsuppressible"));
			} else {
				claims.push({
					record,
					ruleId: named.ruleId,
					level: named.level,
					...(item.reason === undefined ? {} : { reason: item.reason }),
					scope: scopeOf(record),
					range:
						record.form === "instance"
							? undefined
							: layout.ranges.get(record.node),
					matched: 0,
					needsReason: false,
				});
			}
		}
	}
	return claims;
}

/** Whether an offset lies in a raw-text body. */
function inRaw(raw: readonly Range[], offset: number): boolean {
	return raw.some((range) => offset >= range.start && offset < range.end);
}

/**
 * Whether a claim covers a diagnostic with this rule ID: an instance comment covers the diagnostics
 * whose anchor starts on its line; a heading, an item or a block covers those whose anchor starts
 * inside its range. A raw-text body is reached through a block key only.
 */
function covers(claim: Claim, diagnostic: Diagnostic, layout: Layout): boolean {
	if (claim.range === undefined) {
		return diagnostic.anchor.startLine === claim.record.line;
	}
	const start = diagnostic.anchor.offsets.start;
	if (claim.scope !== "block" && inRaw(layout.raw, start)) {
		return false;
	}
	return start >= claim.range.start && start < claim.range.end;
}

/** The rank of a scope: the instance first, then the heading or item, then the block. */
function rankOf(claim: Claim): number {
	if (claim.scope === "instance") {
		return 0;
	}
	return claim.scope === "block" ? 2 : 1;
}

/** The length of the range a claim covers (zero for an instance comment). */
function lengthOf(claim: Claim): number {
	return claim.range === undefined ? 0 : claim.range.end - claim.range.start;
}

/** The most specific of non-empty claims: the lowest rank, then the shortest range, then the first. */
function mostSpecific(claims: readonly Claim[]): Claim {
	return claims.reduce((best, claim) => {
		const better =
			rankOf(claim) < rankOf(best) ||
			(rankOf(claim) === rankOf(best) && lengthOf(claim) < lengthOf(best));
		return better ? claim : best;
	});
}

/**
 * Marks a diagnostic as suppressed when an effective claim covers it. Every covering claim counts as
 * used, and an error without a reason is not suppressed (its claim is reported). A critical diagnostic
 * is returned unchanged.
 */
function suppress(
	diagnostic: Diagnostic,
	claims: readonly Claim[],
	layout: Layout,
): Diagnostic {
	if (diagnostic.level === "critical") {
		return diagnostic;
	}
	const effective: Claim[] = [];
	let covered = false;
	for (const claim of claims) {
		if (
			claim.ruleId !== diagnostic.ruleId ||
			!covers(claim, diagnostic, layout)
		) {
			continue;
		}
		covered = true;
		claim.matched += 1;
		if (claim.reason === undefined && diagnostic.level === "error") {
			claim.needsReason = true;
		} else {
			effective.push(claim);
		}
	}
	if (!covered || effective.length === 0) {
		return diagnostic;
	}
	const best = mostSpecific(effective);
	return {
		...diagnostic,
		suppression: {
			...(best.reason === undefined ? {} : { reason: best.reason }),
			scope: best.scope,
		},
	};
}

/**
 * The suppression pass over the diagnostics of one lint run. `input.document` is the tree the
 * diagnostics were found in, and `input.text` its text. Returns the diagnostics, marked where they are
 * suppressed, followed by the pass's own diagnostics (not sorted). With no suppression in the text the
 * input is returned as it is.
 */
export function applySuppressions(
	diagnostics: Diagnostic[],
	input: SuppressionInput,
): Diagnostic[] {
	const records = readSuppressions(input.document, input.text);
	if (records.length === 0) {
		return diagnostics;
	}
	const layout = layoutOf(input.document, input.text.length);
	const anchors: Anchors = {
		starts: lineStarts(input.text),
		text: input.text,
	};
	const out: Diagnostic[] = [];
	const claims = claimsOf(records, input.rules, layout, anchors, out);
	const marked = diagnostics.map((diagnostic) =>
		suppress(diagnostic, claims, layout),
	);
	for (const claim of claims) {
		if (claim.matched === 0) {
			out.push(
				passDiagnostic(anchors, claim.record.line, "core/unused-suppression"),
			);
		}
		if (claim.needsReason) {
			out.push({
				ruleId: "core/malformed-suppression",
				level: "warn",
				anchor: lineAnchor(anchors.starts, anchors.text, claim.record.line),
				message: { key: "diagnostic_suppression_needs_reason", inputs: {} },
			});
		}
	}
	return [...marked, ...out];
}
