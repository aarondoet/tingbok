/*
 * The plugin's own lint rules, beside the core rules about motions. `builtin:motions/
 * outside-proposer-group` (warn): the meeting type limits proposers to a people group and one is not in it.
 * `builtin:motions/vote-total` (info): more votes were counted than members are listed as attending.
 * `builtin:motions/below-quorum` (warn): a vote was taken below its category's quorum.
 * `builtin:motions/casting-vote` (warn): a casting vote is given where the category allows none, or where
 * the votes are not tied. `builtin:motions/weighted-votes` (warn): votes by weight are given where the
 * category counts no weights. `builtin:motions/decision-refused` (error, so it blocks publishing): another
 * plugin objects to the status in the text. All are pure: the people, the type's settings and the quorum come with the rule
 * context.
 */
import {
	attendeesOf,
	matchPerson,
	type MotionLintData,
	type PluginDiagnostic,
	type RuleContext,
	type SyntaxRoot,
	attendanceOf,
} from "@tingbok/plugin-sdk";
import { parse as parseYaml } from "yaml";
import { isMotionLang, tallyOf, votesValue } from "./model.ts";
import { COMPACT_VOTES, PLACEHOLDER } from "./block.ts";

/** Where the data this plugin gives the lint stands (`server.ts`). */
const PLUGIN = "builtin:motions";

export const REFUSED_RULE = "builtin:motions/decision-refused";
export const REFUSED_MESSAGE = "plugin_builtin_motions_decision_refused";
export const PROPOSER_GROUP_RULE = "builtin:motions/outside-proposer-group";
export const PROPOSER_GROUP_MESSAGE =
	"plugin_builtin_motions_outside_proposer_group";
export const VOTE_TOTAL_RULE = "builtin:motions/vote-total";
export const VOTE_TOTAL_MESSAGE = "plugin_builtin_motions_vote_total";
export const BELOW_QUORUM_RULE = "builtin:motions/below-quorum";
export const BELOW_QUORUM_MESSAGE = "plugin_builtin_motions_vote_below_quorum";
export const CASTING_RULE = "builtin:motions/casting-vote";
export const CASTING_NOT_ALLOWED_MESSAGE =
	"plugin_builtin_motions_casting_not_allowed";
export const CASTING_NO_TIE_MESSAGE = "plugin_builtin_motions_casting_no_tie";
export const WEIGHTED_VOTES_RULE = "builtin:motions/weighted-votes";
export const WEIGHTED_VOTES_MESSAGE =
	"plugin_builtin_motions_weighted_votes_unused";

type Position = {
	start: { line: number; offset?: number };
	end: { line: number; offset?: number };
};

interface MotionNode {
	type: string;
	lang?: string;
	position?: Position;
	frontMatter?: { error?: string; data?: Record<string, unknown> };
}

interface Motion {
	data: Record<string, unknown>;
	anchor: NonNullable<PluginDiagnostic["anchor"]>;
}

/** The motion blocks of the tree with their place; without offsets there is nothing to anchor to. */
function motionsIn(tree: SyntaxRoot): Motion[] {
	return (tree.children as unknown as MotionNode[]).flatMap((node) => {
		const { position, frontMatter } = node;
		if (
			node.type !== "block" ||
			!isMotionLang(node.lang) ||
			frontMatter === undefined ||
			frontMatter.error !== undefined ||
			position?.start.offset === undefined ||
			position.end.offset === undefined
		) {
			return [];
		}
		return [
			{
				data: frontMatter.data!,
				anchor: {
					startLine: position.start.line,
					endLine: position.end.line,
					offsets: {
						start: position.start.offset,
						end: position.end.offset,
					},
				},
			},
		];
	});
}

export function outsideProposerGroup(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const motions = ctx.data[PLUGIN];
	const people = motions?.people;
	if (people === undefined || !motions!.type.proposerGroup) return [];
	return motionsIn(tree).flatMap(({ data, anchor }) => {
		const proposers = Array.isArray(data.proposers) ? data.proposers : [];
		return proposers.flatMap((written): PluginDiagnostic[] => {
			// Who nobody resolves is another rule's warning.
			const person =
				typeof written === "string" ? matchPerson(people, written) : undefined;
			return person === undefined || person.inProposerGroup === true
				? []
				: [
						{
							ruleId: PROPOSER_GROUP_RULE,
							anchor,
							message: {
								key: PROPOSER_GROUP_MESSAGE,
								inputs: { name: person.name },
							},
						},
					];
		});
	});
}

/** The attendees of the protocol's front matter. */
function attendeesIn(tree: SyntaxRoot) {
	const first = tree.children[0] as
		{ type?: string; value?: unknown } | undefined;
	if (first?.type !== "yaml" || typeof first.value !== "string") return [];
	try {
		const data = parseYaml(first.value) as { attendees?: unknown } | null;
		return attendeesOf(data?.attendees);
	} catch {
		return [];
	}
}

/** How many votes a motion counts; undefined without votes or with `M`. */
function totalOf(value: unknown): number | undefined {
	const votes = votesValue(value);
	if (votes === undefined) return undefined;
	const parts: (string | string[])[] =
		typeof votes === "string" ? votes.split("/") : Object.values(votes);
	if (parts.includes(PLACEHOLDER)) return undefined;
	return parts.reduce(
		(sum, part) => sum + (Array.isArray(part) ? part.length : Number(part)),
		0,
	);
}

export function voteTotal(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const attendees = attendeesIn(tree);
	const members = attendees.filter(
		(entry) =>
			!attendanceOf(attendees, ctx.data[PLUGIN]?.people, entry.written).guest,
	).length;
	if (attendees.length === 0) return [];
	return motionsIn(tree).flatMap(({ data, anchor }) => {
		const total = totalOf(data.votes);
		return total === undefined || total <= members
			? []
			: [
					{
						ruleId: VOTE_TOTAL_RULE,
						anchor,
						message: {
							key: VOTE_TOTAL_MESSAGE,
							inputs: { total, members },
						},
					},
				];
	});
}

export function belowQuorum(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const below = new Set(ctx.data[PLUGIN]?.belowQuorum ?? []);
	return motionsIn(tree).flatMap(({ data, anchor }) =>
		typeof data.id === "string" &&
		below.has(data.id) &&
		votesValue(data.votes) !== undefined
			? [
					{
						ruleId: BELOW_QUORUM_RULE,
						anchor,
						message: { key: BELOW_QUORUM_MESSAGE, inputs: { id: data.id } },
					},
				]
			: [],
	);
}

export function decisionRefused(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const refused = ctx.data[PLUGIN]?.refused ?? {};
	return motionsIn(tree).flatMap(({ data, anchor }) => {
		const id = String(data.id);
		const refusal = Object.hasOwn(refused, id) ? refused[id] : undefined;
		// Another status than the refused one is judged at the next check.
		return refusal === undefined || refusal.status !== data.status
			? []
			: [
					{
						ruleId: REFUSED_RULE,
						anchor,
						message: {
							key: REFUSED_MESSAGE,
							inputs: { id, reason: refusal.reason },
						},
					},
				];
	});
}

/** Whether counts that are known show more for than against or the other way round. */
function untied(votes: unknown): boolean {
	const value = votesValue(votes);
	const tally = value === undefined ? undefined : tallyOf(value);
	return (
		tally !== undefined &&
		typeof tally.for === "number" &&
		tally.for !== tally.against
	);
}

/** The category that judges a motion: its own, the one it inherits, or the type's default. */
function categoryOf(data: Record<string, unknown>, motions: MotionLintData) {
	const key =
		(typeof data.category === "string" ? data.category : undefined) ??
		(typeof data.id === "string"
			? motions.inheritedCategories[data.id]
			: undefined) ??
		motions.type.defaultCategory;
	return motions.categories.find((entry) => entry.key === key);
}

export function castingVote(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const motions = ctx.data[PLUGIN];
	if (motions === undefined) return [];
	return motionsIn(tree).flatMap(({ data, anchor }): PluginDiagnostic[] => {
		if (data.casting === undefined) return [];
		// An unknown category is another rule's warning.
		const category = categoryOf(data, motions);
		if (category === undefined) return [];
		const weighted =
			typeof data.weightedVotes === "string" &&
			COMPACT_VOTES.test(data.weightedVotes)
				? data.weightedVotes
				: undefined;
		// Named votes of a weighted category tie or not by weights only the server knows.
		const counted = category.weighted === true ? weighted : data.votes;
		const message =
			category.castingVote !== true
				? CASTING_NOT_ALLOWED_MESSAGE
				: untied(counted)
					? CASTING_NO_TIE_MESSAGE
					: undefined;
		return message === undefined
			? []
			: [
					{
						ruleId: CASTING_RULE,
						anchor,
						message: { key: message, inputs: {} },
					},
				];
	});
}

export function weightedVotes(
	tree: SyntaxRoot,
	ctx: RuleContext,
): PluginDiagnostic[] {
	const motions = ctx.data[PLUGIN];
	if (motions === undefined) return [];
	return motionsIn(tree).flatMap(({ data, anchor }): PluginDiagnostic[] => {
		if (data.weightedVotes === undefined) return [];
		const category = categoryOf(data, motions);
		return category === undefined || category.weighted === true
			? []
			: [
					{
						ruleId: WEIGHTED_VOTES_RULE,
						anchor,
						message: { key: WEIGHTED_VOTES_MESSAGE, inputs: {} },
					},
				];
	});
}
