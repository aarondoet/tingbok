/*
 * What other plugins say about a decision: a rule of their own for the outcome of a vote (`motion.outcome`), and
 * reasons against deciding (`motion.before-decide`).
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { CASTING, RATIONALE_MAX, STATUSES, votesSchema } from "./block.ts";
import type { MotionValues } from "./model.ts";
import type { Judged, Proposal } from "./proposal.ts";
import type { DecisionDenial, MotionOutcome, MotionVote } from "./types.ts";

const count = v.object({
	for: v.union([v.number(), v.literal("M")]),
	against: v.number(),
	abstain: v.number(),
});
const status = v.picklist(STATUSES);

/** The motion a vote or a decision is about; one that was never compiled has no number yet. */
export interface Subject {
	protocolId: string;
	typeId: string;
	motionId?: string;
}

/** How a motion comes to its status. */
export type DecisionWay = "automatic" | "user" | "plugin" | "text";

/** A rationale as a block holds it: one line of limited length. */
export const rationaleText = (text: string | undefined): string | undefined =>
	text?.replace(/\s+/g, " ").trim().slice(0, RATIONALE_MAX) || undefined;

export function createJudge(ctx: Pick<ServerContext, "hooks">) {
	const outcomePoint = ctx.hooks.defineHook(
		"motion.outcome",
		v.object({
			protocolId: v.string(),
			typeId: v.string(),
			motionId: v.optional(v.string()),
			category: v.optional(v.string()),
			votes: votesSchema,
			tally: v.optional(count),
			weightedTally: v.optional(count),
			time: v.optional(v.string()),
			casting: v.optional(v.picklist(CASTING)),
			proposed: v.optional(status),
		}),
	);
	const decidePoint = ctx.hooks.defineHook(
		"motion.before-decide",
		v.object({
			protocolId: v.string(),
			typeId: v.string(),
			motionId: v.optional(v.string()),
			status,
			by: v.picklist(["automatic", "user", "plugin", "text"]),
			userId: v.optional(v.string()),
		}),
	);

	return {
		/** The outcome of a vote: that of the first plugin with a rule for it, else what the category proposes. */
		async outcomeOf(
			subject: Subject,
			values: MotionValues,
			proposal: Proposal,
		): Promise<Judged | undefined> {
			const { votes, time, casting } = values;
			if (votes === undefined) return undefined;
			const { category, tally, weightedTally, outcome } = proposal;
			const vote: MotionVote = {
				...subject,
				votes,
				...(category === undefined ? {} : { category: category.key }),
				...(tally === undefined ? {} : { tally }),
				...(weightedTally === undefined ? {} : { weightedTally }),
				...(time === undefined ? {} : { time }),
				...(casting === undefined ? {} : { casting }),
				...(outcome?.status === undefined ? {} : { proposed: outcome.status }),
			};
			const given = (await ctx.hooks.run(
				outcomePoint as never,
				vote as never,
			)) as unknown as MotionOutcome | undefined;
			if (given === undefined) return outcome;
			const note = rationaleText(given.reason);
			return {
				custom: true,
				...(given.status === undefined ? {} : { status: given.status }),
				...(note === undefined ? {} : { note }),
			};
		},

		/** The first reason a plugin gives against a decision. */
		async refusalOf(
			decision: Subject & {
				status: (typeof STATUSES)[number];
				by: DecisionWay;
				userId?: string;
			},
		): Promise<DecisionDenial | undefined> {
			const [denial] = (await ctx.hooks.run(
				decidePoint as never,
				decision as never,
			)) as unknown as DecisionDenial[];
			return denial;
		},
	};
}

/** The front matter of a motion with another status: the rationale of the one before goes with it. */
export function decidedData(
	data: Readonly<Record<string, unknown>>,
	status: (typeof STATUSES)[number] | "open",
	rationale: string | undefined,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...data };
	delete next.rationale;
	if (status === "open") delete next.status;
	else next.status = status;
	const text = rationaleText(rationale);
	return status === "open" || text === undefined
		? next
		: { ...next, rationale: text };
}
