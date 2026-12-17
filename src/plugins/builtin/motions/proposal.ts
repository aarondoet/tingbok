/*
 * The proposed outcome of one motion: its values, the category that applies and the head counts give the
 * status the rule would set. One function for the card, "Apply" and the automatic write. Pure.
 */
import { PLACEHOLDER } from "./block.ts";
import { type Category, effectiveCategory } from "./category.ts";
import { type MotionValues, tallyOf } from "./model.ts";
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

export interface ProposalFacts {
	categories: readonly Category[];
	type: TypeRules;
	population: Population;
	/** Whether a name in a list of voters is a guest's, who does not vote. */
	isGuest(name: string): boolean;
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

export interface Proposal {
	/** The effective category; without a label it is not one of the instance's. */
	category?: { key: string; label?: string; isDefault: boolean };
	tally?: Tally;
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
): Proposal {
	const category = namedCategory(
		facts.categories,
		values.category,
		facts.type.defaultCategory,
	);
	const found = facts.categories.find((entry) => entry.key === category?.key);
	const tally =
		values.votes === undefined
			? undefined
			: tallyOf(values.votes, facts.isGuest);
	const proposal: Proposal = {
		...(category === undefined ? {} : { category }),
		...(tally === undefined ? {} : { tally }),
	};
	if (values.votes === undefined || category === undefined) return proposal;
	if (found === undefined) {
		return { ...proposal, outcome: refused("unknown-category") };
	}
	const placeholder = tally === undefined || tally.for === PLACEHOLDER;
	const allowed =
		found.allowMajorityPlaceholder === true &&
		facts.type.allowMajorityPlaceholder;
	if (placeholder && (tally === undefined || !allowed)) {
		return { ...proposal, outcome: refused("placeholder-not-allowed") };
	}
	return {
		...proposal,
		outcome: outcomeOf(found.rule, tally!, facts.population),
	};
}
