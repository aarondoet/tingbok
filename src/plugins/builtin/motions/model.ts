/*
 * The pure model of `builtin:motions`: what a protocol's tree says about motions (occurrences and
 * references), the state of a motion as its occurrences add up to it, and the tally of its votes. No I/O.
 */
import type { NodeAccess, SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import {
	CASTING,
	type Casting,
	COMPACT_VOTES,
	DECISION_ALIAS,
	MOTION_ID,
	MOTION_LANG,
	type MotionStatus,
	PLACEHOLDER,
	STATUSES,
	type VoteOption,
	VOTE_TIME,
	type Votes,
} from "./block.ts";
import type { Tallies, Tally } from "./outcome.ts";

/** The values one occurrence writes itself. What it leaves out, it inherits. */
export interface MotionValues {
	status?: MotionStatus;
	/** Why it was decided so. */
	rationale?: string;
	votes?: Votes;
	/** The compact votes by weight. */
	weightedVotes?: string;
	/** When the vote took place, `HH:mm`. */
	time?: string;
	casting?: Casting;
	category?: string;
	/** As written, without `@`, in order. */
	proposers?: string[];
	tags?: string[];
	/** The text of the motion, as plain text. */
	body?: string;
}

/** A place in a protocol: a `motion` or `decision` block, or a `[[M-n]]` reference. */
export interface Appearance {
	motionId: string;
	/** The place among the appearances of the protocol, in document order. */
	position: number;
	kind: "occurrence" | "reference";
	access: NodeAccess;
	/** The agenda item it stands under, counted from 0; -1 before the first one. */
	agendaIndex: number;
}

export interface Occurrence extends Appearance {
	kind: "occurrence";
	values: MotionValues;
}

export interface ProtocolMotions {
	/** Every occurrence and reference, in document order. */
	appearances: (Appearance | Occurrence)[];
}

/** The state of a motion: its values after inheritance. Without a status it is undecided. */
export interface MotionState {
	status?: MotionStatus;
	rationale?: string;
	votes?: Votes;
	weightedVotes?: string;
	time?: string;
	casting?: Casting;
	category?: string;
	proposers: string[];
	tags: string[];
	body: string;
}

type Node = SyntaxNode & { [key: string]: unknown };

/** Whether a block's name is that of a motion. */
export const isMotionLang = (lang: unknown) =>
	lang === MOTION_LANG || lang === DECISION_ALIAS;

/** The plain text of a node. */
function textOf(node: Node): string {
	if (node.type === "wikiLink") return `[[${String(node.target)}]]`;
	if (node.type === "break") return "\n";
	if (node.type === "html") return "";
	if (node.type === "image") return String(node.alt ?? "");
	if (typeof node.value === "string") return node.value;
	const children = (node.children ?? []) as Node[];
	if (node.type === "list") {
		return children.map((child) => `- ${textOf(child)}`).join("\n");
	}
	const blocks = [
		"root",
		"block",
		"listItem",
		"blockquote",
		"footnoteDefinition",
	];
	return blocks.includes(node.type)
		? children
				.map(textOf)
				.filter((text) => text !== "")
				.join("\n\n")
		: children.map(textOf).join("");
}

/** The `#tag`s of a node. */
function tagsIn(node: Node): string[] {
	if (node.type === "tag") return [String(node.name)];
	return ((node.children ?? []) as Node[]).flatMap(tagsIn);
}

/** A list of texts without a leading `@` or `#`, each once; undefined when it names nothing. */
function listValue(value: unknown): string[] | undefined {
	const list = [
		...new Set(
			(Array.isArray(value) ? value : [])
				.map((entry) => String(entry).replace(/^[@#]/, "").trim())
				.filter(Boolean),
		),
	];
	return list.length === 0 ? undefined : list;
}

/** Votes as written: a compact text, or names per option. Anything else is left out. */
export function votesValue(value: unknown): Votes | undefined {
	if (typeof value === "string") {
		return COMPACT_VOTES.test(value) ? value : undefined;
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return undefined;
	}
	const named: Record<string, string[] | typeof PLACEHOLDER> = {};
	for (const option of ["for", "against", "abstain"] as const) {
		const entry = (value as Record<string, unknown>)[option];
		if (entry === PLACEHOLDER) named[option] = PLACEHOLDER;
		else if (Array.isArray(entry)) named[option] = listValue(entry) ?? [];
	}
	return Object.keys(named).length === 0 ? undefined : (named as Votes);
}

/** The values a block's front matter writes, without what its content adds. */
export const fieldValues = (
	fields: Readonly<Record<string, unknown>>,
): MotionValues =>
	valuesOf(fields, { type: "root", children: [] } as unknown as Node);

/** The values a block's front matter and content write. */
function valuesOf(
	fields: Readonly<Record<string, unknown>>,
	content: Node,
): MotionValues {
	const values: MotionValues = {};
	const put = <K extends keyof MotionValues>(
		key: K,
		value: MotionValues[K],
	) => {
		if (value !== undefined) values[key] = value;
	};
	put(
		"status",
		STATUSES.find((candidate) => candidate === fields.status),
	);
	const rationale =
		typeof fields.rationale === "string" ? fields.rationale.trim() : "";
	put("rationale", rationale === "" ? undefined : rationale);
	put("votes", votesValue(fields.votes));
	put(
		"weightedVotes",
		typeof fields.weightedVotes === "string" &&
			COMPACT_VOTES.test(fields.weightedVotes)
			? fields.weightedVotes
			: undefined,
	);
	put(
		"time",
		typeof fields.time === "string" && VOTE_TIME.test(fields.time)
			? fields.time
			: undefined,
	);
	put(
		"casting",
		CASTING.find((candidate) => candidate === fields.casting),
	);
	const category = fields.category;
	put(
		"category",
		typeof category === "string" && category.trim() !== ""
			? category.trim()
			: undefined,
	);
	put("proposers", listValue(fields.proposers));
	put(
		"tags",
		listValue([...(listValue(fields.tags) ?? []), ...tagsIn(content)]),
	);
	const body = textOf(content).trim();
	put("body", body === "" ? undefined : body);
	return values;
}

/**
 * The motions of a protocol's tree. Blocks without an ID are not motions yet: the compile gives them one.
 */
export function motionsOf(tree: SyntaxRoot): ProtocolMotions {
	const appearances: (Appearance | Occurrence)[] = [];
	let agendaIndex = -1;

	const add = (node: Node, motionId: string, values?: MotionValues) => {
		const place = {
			motionId,
			position: appearances.length,
			access: node.access,
			agendaIndex,
		};
		appearances.push(
			values === undefined
				? { ...place, kind: "reference" }
				: { ...place, kind: "occurrence", values },
		);
	};

	const visit = (node: Node) => {
		if (node.type === "block" && isMotionLang(node.lang)) {
			const front = node.frontMatter as {
				error?: string;
				data?: Record<string, unknown>;
			};
			const fields = front.error === undefined ? (front.data ?? {}) : {};
			const id = String(fields.id);
			// A motion in an internal part is a critical diagnostic and is not indexed.
			if (MOTION_ID.test(id) && node.access === "public") {
				add(node, id, valuesOf(fields, node));
			}
		} else if (node.type === "wikiLink") {
			const target = String(node.target).trim();
			if (MOTION_ID.test(target)) add(node, target);
		}
		for (const child of (node.children ?? []) as Node[]) visit(child);
	};

	for (const child of tree.children as Node[]) {
		if (child.type === "heading" && child.depth === 2) agendaIndex += 1;
		visit(child);
	}
	return { appearances };
}

/** The occurrences among the appearances. */
export function occurrencesOf(motions: ProtocolMotions): Occurrence[] {
	return motions.appearances.filter(
		(entry): entry is Occurrence => entry.kind === "occurrence",
	);
}

/**
 * The appearances whose motion was issued by the plugin. An ID is written by the compile only: a typed ID that
 * was never issued refers to no motion, so it creates none and counts for nothing.
 */
export function issuedOnly(
	motions: ProtocolMotions,
	issued: ReadonlySet<string>,
): ProtocolMotions {
	return {
		appearances: motions.appearances.filter((entry) =>
			issued.has(entry.motionId),
		),
	};
}

/**
 * The state of a motion from the values of its occurrences, earliest first: each one overrides what it
 * writes and inherits the rest. A rationale belongs to its status: one that writes a status without a
 * rationale inherits none.
 */
export function stateOf(occurrences: readonly MotionValues[]): MotionState {
	const state: MotionState = { proposers: [], tags: [], body: "" };
	for (const values of occurrences) {
		if (values.status !== undefined) delete state.rationale;
		Object.assign(state, values);
	}
	return state;
}

/** The names a vote lists, per option; empty for the compact form. */
export function votersOf(votes: Votes | undefined): [VoteOption, string][] {
	if (votes === undefined || typeof votes === "string") return [];
	return (["for", "against", "abstain"] as const).flatMap((option) => {
		const names = votes[option];
		return Array.isArray(names)
			? names.map((name): [VoteOption, string] => [option, name])
			: [];
	});
}

/**
 * The counts of a vote. Guests do not vote: `isGuest` names those left out of the lists. Undefined for `M`
 * anywhere but first in the compact form.
 */
export function tallyOf(
	votes: Votes,
	isGuest: (name: string) => boolean = () => false,
): Tally | undefined {
	if (typeof votes === "string") {
		const [yes, against, abstain] = votes.split("/") as [
			string,
			string,
			string,
		];
		if (against === PLACEHOLDER || abstain === PLACEHOLDER) return undefined;
		return {
			for: yes === PLACEHOLDER ? PLACEHOLDER : Number(yes),
			against: Number(against),
			abstain: Number(abstain),
		};
	}
	if (Object.values(votes).includes(PLACEHOLDER)) return undefined;
	const counts = { for: 0, against: 0, abstain: 0 };
	for (const [option, name] of votersOf(votes)) {
		if (!isGuest(name)) counts[option] += 1;
	}
	return counts;
}

/** What one name in a named vote stands for: its heads (itself and those it represents) and their weight. */
export interface VoterWeight {
	heads: number;
	weight: number;
}

/**
 * The tallies of a vote, by heads and by weight. Compact votes give the heads, and `weightedVotes` the weights.
 * Named votes give both from the voters at the time of the vote: a name counts for the heads and the weight it
 * stands for (a proxy holder for those it represents too). A name that is no voter counts one head, unless it
 * is a guest's, and leaves the weight unknown; so does a vote without the voters. Undefined where `tallyOf` is.
 */
export function talliesOf(
	votes: Votes,
	weightedVotes: string | undefined,
	options: {
		isGuest?: (name: string) => boolean;
		/** The voter a name means; absent when the attendance is not known. */
		voterOf?: (name: string) => VoterWeight | undefined;
	} = {},
): Tallies | undefined {
	const isGuest = options.isGuest ?? (() => false);
	const heads = tallyOf(votes, isGuest);
	if (heads === undefined) return undefined;
	if (typeof votes === "string") {
		const weighted =
			weightedVotes === undefined ? undefined : tallyOf(weightedVotes);
		return { heads, ...(weighted === undefined ? {} : { weighted }) };
	}
	const voterOf = options.voterOf;
	const counts = { for: 0, against: 0, abstain: 0 };
	const weights = { for: 0, against: 0, abstain: 0 };
	let known = voterOf !== undefined;
	for (const [option, name] of votersOf(votes)) {
		const voter = voterOf?.(name);
		if (voter !== undefined) {
			counts[option] += voter.heads;
			weights[option] += voter.weight;
		} else if (!isGuest(name)) {
			counts[option] += 1;
			known = false;
		}
	}
	return { heads: counts, ...(known ? { weighted: weights } : {}) };
}

/** The front matter of every motion block of a tree, nested ones included, in the order of the text. */
export function motionBlocksOf(tree: SyntaxRoot): Record<string, unknown>[] {
	const found: Record<string, unknown>[] = [];
	const visit = (node: Node) => {
		if (node.type === "block" && isMotionLang(node.lang)) {
			found.push(
				(node.frontMatter as { data?: Record<string, unknown> } | undefined)
					?.data ?? {},
			);
		}
		for (const child of (node.children ?? []) as Node[]) visit(child);
	};
	for (const child of tree.children as Node[]) visit(child);
	return found;
}

/** What the attendance is asked for: the time of a vote and its motion. */
export interface VoteAt {
	time?: string;
	motionId?: string;
}

/** The vote that the front matter of a motion block records. */
export function voteAtOf({
	id,
	time,
}: Readonly<Record<string, unknown>>): VoteAt {
	return {
		...(typeof time === "string" && VOTE_TIME.test(time) ? { time } : {}),
		...(typeof id === "string" && MOTION_ID.test(id) ? { motionId: id } : {}),
	};
}
