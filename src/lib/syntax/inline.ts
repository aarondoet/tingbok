/**
 * The generic inline tokens of the document format: `@name`, a person reference,
 * and `#tag`, a tag, plus the inline triggers that plugins contribute. `[[ID]]` is the wiki-link
 * extension of the parser (wiki-link.ts), so it is not tokenised here.
 *
 * The tokens are an mdast pass over the text nodes after the parse. Code, HTML, links and
 * definitions are left alone. A token is a node of its own (`mention`, `tag` or the plugin's
 * node), so a serialiser writes its `value` back unchanged.
 *
 * `@name` is resolved in a second pass (`resolveMentions`): the caller passes the resolver, which
 * on the server asks the `mention.resolve` hook. The pass is pure given that resolver. The
 * claims of the providers are grouped by tier: the best tier with a claim wins, and
 * two different people in that tier make the name ambiguous and leave it unresolved.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type {
	MentionClaim,
	MentionContext,
	MentionTier,
} from "@tingbok/plugin-sdk";
import type { Node as MdastNode, Root } from "mdast";

/** A source position, as mdast gives it (the `unist` types, through mdast). */
type Position = NonNullable<MdastNode["position"]>;
type Point = Position["start"];

/** A token node: a `type`, its `value` (the source text) and the plugin's own fields. */
export interface InlineNode extends MdastNode {
	[key: string]: unknown;
}

/** An inline trigger: a pattern that finds tokens, and the node a match becomes. */
export interface InlineRule {
	/** The trigger character or sequence the pattern starts with; claimed by one contribution. */
	trigger: string;
	pattern: RegExp;
	toNode(match: RegExpMatchArray): InlineNode;
}

/** The trigger strings that core claims: `@` and `#` (the `[[ID]]` wiki-link is core too). */
export const CORE_TRIGGERS: readonly string[] = ["@", "#", "[["];

/** A name: letters, digits and underscores, with dots and hyphens inside but not at either end. */
const NAME = String.raw`[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?`;
const TAG_NAME = String.raw`[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?`;

/** `@name`, not in the middle of a word or an address (`a@b.c`). */
export const MENTION_RULE: InlineRule = {
	trigger: "@",
	pattern: new RegExp(
		String.raw`(?<![\p{L}\p{N}_@.+-])@(?<name>${NAME})`,
		"gu",
	),
	toNode: (match) => ({
		type: "mention",
		name: (match.groups as Record<string, string>).name,
		value: match[0],
	}),
};

/** `#tag`, not inside a word, a path or a fragment. */
export const TAG_RULE: InlineRule = {
	trigger: "#",
	pattern: new RegExp(
		String.raw`(?<![\p{L}\p{N}_&#/])#(?<name>${TAG_NAME})`,
		"gu",
	),
	toNode: (match) => ({
		type: "tag",
		name: (match.groups as Record<string, string>).name,
		value: match[0],
	}),
};

/** The nodes whose text is not tokenised: code, HTML, links, images, definitions and references. */
const OPAQUE = new Set([
	"code",
	"inlineCode",
	"html",
	"raw",
	"link",
	"linkReference",
	"image",
	"imageReference",
	"definition",
	"footnoteReference",
	"wikiLink",
]);

interface Hit {
	start: number;
	end: number;
	order: number;
	node: InlineNode;
}

/**
 * The non-overlapping matches of all rules in a text, earliest first. Where two matches start at
 * the same place, the earlier rule (core first, then plugins in registration order) wins.
 */
function hitsIn(value: string, rules: readonly InlineRule[]): Hit[] {
	const hits: Hit[] = [];
	rules.forEach((rule, order) => {
		const flags = `${rule.pattern.flags.replace(/[gy]/g, "")}g`;
		for (const match of value.matchAll(
			new RegExp(rule.pattern.source, flags),
		)) {
			if (match[0].length === 0) {
				continue;
			}
			const start = match.index as number; // matchAll always sets the index
			hits.push({
				start,
				end: start + match[0].length,
				order,
				node: rule.toNode(match),
			});
		}
	});
	hits.sort((a, b) => a.start - b.start || a.order - b.order);
	const chosen: Hit[] = [];
	let cursor = 0;
	for (const hit of hits) {
		if (hit.start >= cursor) {
			chosen.push(hit);
			cursor = hit.end;
		}
	}
	return chosen;
}

/** The point at a character index of a text whose first character is at `start`. */
function pointAt(start: Point, value: string, index: number): Point {
	const offset = (start.offset as number) + index;
	const lines = value.slice(0, index).split(/\r\n|\r|\n/);
	if (lines.length === 1) {
		return { line: start.line, column: start.column + index, offset };
	}
	return {
		line: start.line + lines.length - 1,
		column: (lines.at(-1) as string).length + 1,
		offset,
	};
}

/**
 * The position of a text node whose value is exactly its source. An escape (`\@`) or an entity
 * changes the value, so its text is left as written: no token is read from it.
 */
function exactPosition(node: InlineNode): Position | undefined {
	const position = node.position;
	const value = node.value as string;
	if (
		position?.start.offset === undefined ||
		position.end.offset === undefined ||
		position.end.offset - position.start.offset !== value.length
	) {
		return undefined;
	}
	return position;
}

/** Splits one text node into text and token nodes; a text that is not exactly its source stays whole. */
function splitText(
	node: InlineNode,
	rules: readonly InlineRule[],
): InlineNode[] {
	const origin = exactPosition(node);
	const value = node.value as string;
	const hits = origin === undefined ? [] : hitsIn(value, rules);
	if (origin === undefined || hits.length === 0) {
		return [node];
	}
	const at = (from: number, to: number): Position => ({
		start: pointAt(origin.start, value, from),
		end: pointAt(origin.start, value, to),
	});
	const pieces: InlineNode[] = [];
	let cursor = 0;
	const text = (from: number, to: number) => {
		if (to > from) {
			pieces.push({
				type: "text",
				value: value.slice(from, to),
				position: at(from, to),
			} as InlineNode);
		}
	};
	for (const hit of hits) {
		text(cursor, hit.start);
		pieces.push({
			...hit.node,
			position: at(hit.start, hit.end),
		} as InlineNode);
		cursor = hit.end;
	}
	text(cursor, value.length);
	return pieces;
}

/** Tokenises the text nodes below a parent, except inside opaque nodes. */
function tokenise(parent: InlineNode, rules: readonly InlineRule[]): void {
	const children = parent.children as InlineNode[] | undefined;
	if (children === undefined) {
		return;
	}
	const tokenised = children.flatMap((child) => {
		if (child.type === "text") {
			return splitText(child, rules);
		}
		if (!OPAQUE.has(child.type)) {
			tokenise(child, rules);
		}
		return [child];
	});
	(parent as { children?: InlineNode[] }).children = tokenised;
}

/**
 * Adds the inline tokens to a parsed tree: `@name` and `#tag`, then the plugins' triggers. The
 * tree is changed in place and returned.
 */
export function applyInlineTokens(
	tree: Root,
	triggers: readonly InlineRule[] = [],
): Root {
	tokenise(tree as unknown as InlineNode, [
		MENTION_RULE,
		TAG_RULE,
		...triggers,
	]);
	return tree;
}

/** The `#tag` names of a tree, in every part of it: sorted, each once. Code and HTML have none. */
export function tagsIn(tree: Root): string[] {
	const names = new Set<string>();
	const visit = (node: InlineNode): void => {
		if (node.type === "tag") names.add(node.name as string);
		for (const child of (node.children ?? []) as InlineNode[]) visit(child);
	};
	visit(tree as unknown as InlineNode);
	return [...names].sort();
}

/** The tiers, best first: the field owner, the protocol's providers, the registry, the directory. */
export const MENTION_TIERS: readonly MentionTier[] = [
	"field",
	"protocol",
	"registry",
	"directory",
];

/** The outcome of one mention: the person it names, nobody, or several people of the best tier. */
export type MentionChoice =
	| { kind: "resolved"; claim: MentionClaim }
	| { kind: "unresolved" }
	| { kind: "ambiguous"; claims: MentionClaim[] };

/**
 * Chooses the person a name refers to from the providers' claims. The best tier with a claim
 * decides. Claims of that tier naming one person (the same kind and id) resolve; claims naming
 * different people are ambiguous.
 */
export function chooseMention(claims: readonly MentionClaim[]): MentionChoice {
	for (const tier of MENTION_TIERS) {
		const inTier = claims.filter((claim) => claim.tier === tier);
		if (inTier.length === 0) {
			continue;
		}
		const distinct = new Map<string, MentionClaim>();
		for (const claim of inTier) {
			const key = `${claim.kind}:${claim.id}`;
			if (!distinct.has(key)) {
				distinct.set(key, claim);
			}
		}
		if (distinct.size === 1) {
			return { kind: "resolved", claim: inTier[0] as MentionClaim };
		}
		return { kind: "ambiguous", claims: [...distinct.values()] };
	}
	return { kind: "unresolved" };
}

/**
 * The autocomplete order of candidates: the tier, then the label, then the person. The same
 * person from two providers is listed once, under the better tier.
 */
export function rankMentionClaims(
	claims: readonly MentionClaim[],
): MentionClaim[] {
	const best = new Map<string, MentionClaim>();
	for (const claim of claims) {
		const key = `${claim.kind}:${claim.id}`;
		const current = best.get(key);
		if (
			current === undefined ||
			MENTION_TIERS.indexOf(claim.tier) < MENTION_TIERS.indexOf(current.tier)
		) {
			best.set(key, claim);
		}
	}
	return [...best.values()].sort(
		(a, b) =>
			MENTION_TIERS.indexOf(a.tier) - MENTION_TIERS.indexOf(b.tier) ||
			a.label.localeCompare(b.label) ||
			a.id.localeCompare(b.id),
	);
}

/** Asks the providers for the claims on one name, in one context (the `mention.resolve` hook on the server). */
export type MentionResolver = (
	name: string,
	context: MentionContext,
) => Promise<readonly MentionClaim[]>;

/** A warning from the mention pass: an unknown or an ambiguous name. */
export interface MentionFinding {
	ruleId: "core/unresolved-mention" | "core/ambiguous-mention";
	level: "warn";
	name: string;
	position: Position | undefined;
}

/**
 * Resolves every mention of a tree: each mention node gets `resolution`, the choice for its name.
 * The same name is asked once per call. Returns the warnings, in document order.
 */
export async function resolveMentions(
	tree: Root,
	resolver: MentionResolver,
	scope: MentionContext,
): Promise<MentionFinding[]> {
	const choices = new Map<string, Promise<MentionChoice>>();
	const findings: MentionFinding[] = [];
	const visit = async (node: InlineNode): Promise<void> => {
		if (node.type === "mention") {
			const name = (node as InlineNode).name as string;
			const key = `${scope.field ?? ""}\u0000${name}`;
			let choice = choices.get(key);
			if (choice === undefined) {
				choice = resolver(name, scope).then(chooseMention);
				choices.set(key, choice);
			}
			const resolved = await choice;
			(node as InlineNode).resolution = resolved;
			if (resolved.kind !== "resolved") {
				findings.push({
					ruleId:
						resolved.kind === "ambiguous"
							? "core/ambiguous-mention"
							: "core/unresolved-mention",
					level: "warn",
					name,
					position: node.position,
				});
			}
		}
		for (const child of (node.children ?? []) as InlineNode[]) {
			await visit(child);
		}
	};
	await visit(tree as unknown as InlineNode);
	return findings;
}
