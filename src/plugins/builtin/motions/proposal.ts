/*
 * The proposed outcome of one motion: its values, the category that applies and the head counts give the
 * status the rule would set. One function for the card, "Apply" and the automatic write. Pure.
 */
import { type MotionStatus, PLACEHOLDER } from "./block.ts";
import { type Category, effectiveCategory } from "./category.ts";
import {
	type MotionValues,
	talliesOf,
	type VoteAt,
	type VoterWeight,
} from "./model.ts";
import {
	outcomeOf,
	type Outcome,
	type Population,
	type Tally,
	type Unevaluable,
} from "./outcome.ts";

/** What the meeting type of the protocol says about motions. */
export interface TypeRules {
	defaultCategory?: string | undefined;
	allowMajorityPlaceholder: boolean;
}

/** The attendance at the time of a vote: the head counts, and the voters when they are known. */
export interface AttendanceAt {
	population: Population;
	/** The voter a name in a named vote means; absent while the attendance is not known. */
	voterOf?: (name: string) => VoterWeight | undefined;
	/** Whether a name in a list of voters is that of somebody without the right to vote, such as a guest. */
	isGuest(name: string): boolean;
}

export interface ProposalFacts {
	categories: readonly Category[];
	type: TypeRules;
	/** The attendance for a vote: at its time of the meeting (`HH:mm`), the whole meeting's without one. */
	at(vote: VoteAt): AttendanceAt;
}

export type ProposalReason =
	| Unevaluable
	/** `M` where the meeting type, the category or the place in the votes does not allow it. */
	| "placeholder-not-allowed"
	/** The category is not one of the instance's. */
	| "unknown-category";

export type Proposed =
	| Extract<Outcome, { yes: number }>
	| { status: undefined; reason: ProposalReason };

/** An outcome that another plugin gave in place of the category's rule; without a status there is none yet. */
export interface CustomOutcome {
	custom: true;
	status?: MotionStatus;
	/** Why, in the words of that plugin. */
	note?: string;
}

/** The outcome a motion is shown with: the category's, or another plugin's. */
export type Judged = Proposed | CustomOutcome;

export interface Proposal {
	/** The effective category; without a label it is not one of the instance's. */
	category?: { key: string; label?: string; isDefault: boolean };
	tally?: Tally;
	/** The tally by weight, when it is known. */
	weightedTally?: Tally;
	/** Only for a motion with votes and a category. */
	outcome?: Proposed;
}

const refused = (reason: ProposalReason): Proposed => ({
	status: undefined,
	reason,
});

/** The category of a motion as it is shown; without a label it is not one of the instance's. */
export function namedCategory(
	categories: readonly Category[],
	explicit: string | undefined,
	defaultCategory: string | undefined,
): Proposal["category"] {
	const effective = effectiveCategory(explicit, defaultCategory);
	const found = categories.find((entry) => entry.key === effective?.key);
	return effective && found ? { ...effective, label: found.label } : effective;
}

export function proposalOf(
	values: MotionValues,
	facts: ProposalFacts,
	motionId?: string,
): Proposal {
	const category = namedCategory(
		facts.categories,
		values.category,
		facts.type.defaultCategory,
	);
	const found = facts.categories.find((entry) => entry.key === category?.key);
	const attendance = facts.at({
		...(values.time === undefined ? {} : { time: values.time }),
		...(motionId === undefined ? {} : { motionId }),
	});
	const tallies =
		values.votes === undefined
			? undefined
			: talliesOf(values.votes, values.weightedVotes, {
					isGuest: attendance.isGuest,
					...(attendance.voterOf === undefined
						? {}
						: { voterOf: attendance.voterOf }),
				});
	const proposal: Proposal = {
		...(category === undefined ? {} : { category }),
		...(tallies === undefined ? {} : { tally: tallies.heads }),
		...(tallies?.weighted === undefined
			? {}
			: { weightedTally: tallies.weighted }),
	};
	if (values.votes === undefined || category === undefined) return proposal;
	if (found === undefined) {
		return { ...proposal, outcome: refused("unknown-category") };
	}
	const placeholder =
		tallies === undefined ||
		tallies.heads.for === PLACEHOLDER ||
		tallies.weighted?.for === PLACEHOLDER;
	const allowed =
		found.allowMajorityPlaceholder === true &&
		facts.type.allowMajorityPlaceholder;
	if (placeholder && (tallies === undefined || !allowed)) {
		return { ...proposal, outcome: refused("placeholder-not-allowed") };
	}
	return {
		...proposal,
		outcome: outcomeOf(
			found.rule,
			tallies!,
			attendance.population,
			values.casting,
		),
	};
}
