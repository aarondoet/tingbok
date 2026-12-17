/*
 * The outcome of a vote under a category's rule. Pure: the caller counts the votes and takes the head
 * counts. `M` as the yes count is replaced by the smallest count that satisfies the threshold, so the result
 * `accepted` is never overstated; where only the exact count could decide, there is no outcome.
 */
import type { MotionStatus } from "./block.ts";
import type { Rule } from "./category.ts";

/** The head counts of a protocol; one that is not known is left out. */
export interface Population {
	/** The members present; guests are not counted. */
	present?: number;
	/** All members of the meeting type. */
	members?: number;
}

export interface Tally {
	for: number | "M";
	against: number;
	abstain: number;
}

export type Unevaluable =
	/** The rule needs the members present, which are not recorded. */
	| "no-attendance"
	/** The rule needs the number of members, which is not known. */
	| "no-members"
	/** Fewer members present than the quorum. */
	| "quorum"
	/** `M`, and only the exact yes count could tell. */
	| "placeholder";

export type Outcome =
	| { status: MotionStatus; yes: number }
	| { status: undefined; reason: Unevaluable };

const unevaluable = (reason: Unevaluable): Outcome => ({
	status: undefined,
	reason,
});

interface Fraction {
	num: number;
	den: number;
	strict?: boolean | undefined;
}

/** Whether `part / whole` reaches the fraction, or exceeds it when strict. Nothing of nothing does not. */
function reaches(part: number, whole: number, fraction: Fraction): boolean {
	if (whole === 0) return false;
	const left = part * fraction.den;
	const right = fraction.num * whole;
	return fraction.strict ? left > right : left >= right;
}

/** Whether `part / whole` stays within the fraction, or below it when strict. */
function within(part: number, whole: number, fraction: Fraction): boolean {
	const left = part * fraction.den;
	const right = fraction.num * whole;
	return fraction.strict ? left < right : left <= right;
}

/** The population a basis names, for a tally with the given yes votes. */
function sizeOf(
	basis: Rule["basis"],
	tally: { for: number; against: number; abstain: number },
	population: Population,
	withAbstentions: boolean,
): number {
	if (basis === "present") return population.present!;
	if (basis === "members") return population.members!;
	return tally.for + tally.against + (withAbstentions ? tally.abstain : 0);
}

/** The smallest yes count that satisfies the threshold, if any can. */
export function smallestYes(
	rule: Rule,
	tally: { against: number; abstain: number },
	population: Population,
): number | undefined {
	const satisfies = (yes: number) =>
		reaches(
			yes,
			sizeOf(
				rule.basis,
				{ ...tally, for: yes },
				population,
				rule.abstentions === "against",
			),
			rule.threshold,
		);
	// The threshold is monotone in the yes votes; a majority has at least one.
	let low = 1;
	let high =
		rule.basis === "cast"
			? (tally.against + tally.abstain + 1) * (rule.threshold.den + 1)
			: rule.basis === "present"
				? population.present!
				: population.members!;
	if (high < 1 || !satisfies(high)) return undefined;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		if (satisfies(middle)) high = middle;
		else low = middle + 1;
	}
	return low;
}

export function outcomeOf(
	rule: Rule,
	tally: Tally,
	population: Population,
): Outcome {
	const of = rule.maxAbstention && (rule.maxAbstention.of ?? "cast");
	const needsPresent =
		rule.basis === "present" || of === "present" || rule.quorum !== undefined;
	if (needsPresent && !population.present) return unevaluable("no-attendance");
	if ((rule.basis === "members" || of === "members") && !population.members) {
		return unevaluable("no-members");
	}
	if (rule.quorum !== undefined && population.present! < rule.quorum.min) {
		return unevaluable("quorum");
	}
	const placeholder = tally.for === "M";
	const yes =
		tally.for === "M" ? smallestYes(rule, tally, population) : tally.for;
	if (yes === undefined) return unevaluable("placeholder");
	const counted = { ...tally, for: yes };
	const accepted = reaches(
		yes,
		sizeOf(rule.basis, counted, population, rule.abstentions === "against"),
		rule.threshold,
	);
	const limited =
		rule.maxAbstention !== undefined &&
		!within(
			tally.abstain,
			sizeOf(of!, counted, population, true),
			rule.maxAbstention,
		);
	// A limit on the votes cast depends on the yes count, which `M` does not record.
	if (limited && placeholder && of === "cast")
		return unevaluable("placeholder");
	return { status: accepted && !limited ? "accepted" : "declined", yes };
}
