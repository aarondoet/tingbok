/*
 * The outcome of a vote under a category's rule. Pure: the caller counts the votes and takes the head counts.
 * Every condition must hold. A condition reads the head tally, or with `weighted` the weighted tally and the
 * weighted bases. `M` as a tally's yes count is replaced by the smallest count that satisfies every condition
 * reading that tally, so the result `accepted` is never overstated; where only the exact count could decide,
 * there is no outcome.
 */
import type { MotionStatus } from "./block.ts";
import type { Basis, Condition, Rule } from "./category.ts";

/** A fraction to reach, or with `strict` to exceed. */
export interface Fraction {
	num: number;
	den: number;
	strict?: boolean | undefined;
}

/** A meeting type's quorum, as `builtin:attendance` gives it. */
export interface MeetingQuorum {
	min?: number | undefined;
	fraction?: Fraction | undefined;
	weighted?: boolean | undefined;
}

/** The head counts at the time of the vote; one that is not known is left out. */
export interface Population {
	/** The members present, with those represented by proxy; guests are not counted. */
	present?: number;
	/** All members of the meeting type. */
	members?: number;
	/** The vote weight of the members present. */
	presentWeight?: number;
	/** The vote weight of all members. */
	membersWeight?: number;
	/** The meeting type's quorum: `null` when it sets none, left out when it is not known. */
	meetingQuorum?: MeetingQuorum | null;
}

export interface Tally {
	for: number | "M";
	against: number;
	abstain: number;
}

/** The tallies of a vote: by heads, and by vote weight when it is known. */
export interface Tallies {
	heads: Tally;
	weighted?: Tally;
}

export type Unevaluable =
	/** The rule needs the members present, which are not recorded. */
	| "no-attendance"
	/** The rule needs the number of members, which is not known. */
	| "no-members"
	/** Fewer members present than the quorum. */
	| "quorum"
	/** `M`, and only the exact yes count could tell. */
	| "placeholder"
	/** A weighted condition, and the weighted votes are not known. */
	| "weighted-votes"
	/** A tie that only the chair's casting vote can decide, and none is recorded. */
	| "casting";

export type Outcome =
	| {
			status: MotionStatus;
			/** The yes votes by heads (for `M`, the smallest count that carries the rule). */
			yes: number;
			/** The yes votes by weight, when the weighted votes are known. */
			weightedYes?: number;
			/** The quorum is not met, and the category presumes it: decided, with a warning. */
			belowQuorum?: true;
	  }
	| { status: undefined; reason: Unevaluable };

/** The chair's casting vote on a tie. */
export type Casting = "for" | "against";

const unevaluable = (reason: Unevaluable): Outcome => ({
	status: undefined,
	reason,
});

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

type Counted = { for: number; against: number; abstain: number };

/** The population a basis names, by heads or by weight, for a tally with the given yes votes. */
function sizeOf(
	basis: Basis,
	tally: Counted,
	population: Population,
	byWeight: boolean,
	withAbstentions: boolean,
): number {
	if (basis === "present") {
		return byWeight ? population.presentWeight! : population.present!;
	}
	if (basis === "members") {
		return byWeight ? population.membersWeight! : population.members!;
	}
	return tally.for + tally.against + (withAbstentions ? tally.abstain : 0);
}

const isWeighted = (condition: Condition) => condition.weighted === true;

/** Whether one condition holds for a tally. */
function holds(
	condition: Condition,
	tally: Counted,
	population: Population,
): boolean {
	const byWeight = isWeighted(condition);
	if (condition.kind === "count") return tally.for >= condition.min;
	if (condition.kind === "share") {
		return reaches(
			tally.for,
			sizeOf(
				condition.basis,
				tally,
				population,
				byWeight,
				condition.abstentions === "against",
			),
			condition.threshold,
		);
	}
	return within(
		tally.abstain,
		sizeOf(condition.of, tally, population, byWeight, true),
		condition.max,
	);
}

/** A condition that grows with the yes votes: a share or a least number. */
type Growing = Exclude<Condition, { kind: "abstentions" }>;

/** The largest yes count worth trying for a condition: beyond it nothing changes. */
function ceilingOf(
	condition: Growing,
	tally: { against: number; abstain: number },
	population: Population,
): number {
	const byWeight = isWeighted(condition);
	if (condition.kind === "count") return condition.min;
	if (condition.basis === "cast") {
		return (tally.against + tally.abstain + 1) * (condition.threshold.den + 1);
	}
	return sizeOf(
		condition.basis,
		{ ...tally, for: 0 },
		population,
		byWeight,
		false,
	);
}

/**
 * The smallest yes count that satisfies the conditions (the share and count ones; a limit on abstentions does
 * not grow with the yes votes), if any can. All of them are monotone in the yes votes; a majority has one.
 */
export function smallestYes(
	conditions: readonly Condition[],
	tally: { against: number; abstain: number },
	population: Population,
): number | undefined {
	const growing = conditions.filter(
		(condition): condition is Growing => condition.kind !== "abstentions",
	);
	const satisfies = (yes: number) =>
		growing.every((condition) =>
			holds(condition, { ...tally, for: yes }, population),
		);
	let low = 1;
	let high = Math.max(
		0,
		...growing.map((condition) => ceilingOf(condition, tally, population)),
	);
	if (high < 1 || !satisfies(high)) return undefined;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		if (satisfies(middle)) high = middle;
		else low = middle + 1;
	}
	return low;
}

/** What a rule reads: the members present and all members, by heads or by weight. */
function needsOf(rule: Rule, population: Population) {
	const needs = { present: false, members: false };
	const need = (basis: Basis) => {
		if (basis === "present") needs.present = true;
		if (basis === "members") needs.members = true;
	};
	for (const condition of rule.conditions) {
		if (condition.kind === "share") need(condition.basis);
		if (condition.kind === "abstentions") need(condition.of);
	}
	const quorum = quorumOf(rule, population);
	if (rule.quorum !== undefined) needs.present = true;
	if (quorum?.fraction !== undefined) needs.members = true;
	return needs;
}

/** The quorum that applies: the category's own, the meeting type's, or none. */
function quorumOf(
	rule: Rule,
	population: Population,
): MeetingQuorum | undefined {
	const quorum = rule.quorum;
	if (quorum === undefined) return undefined;
	if ("meeting" in quorum) return population.meetingQuorum ?? undefined;
	return quorum;
}

/** Whether the members present meet a quorum. */
function quorate(quorum: MeetingQuorum, population: Population): boolean {
	if (quorum.min !== undefined && population.present! < quorum.min)
		return false;
	if (quorum.fraction === undefined) return true;
	return quorum.weighted
		? reaches(
				population.presentWeight!,
				population.membersWeight!,
				quorum.fraction,
			)
		: reaches(population.present!, population.members!, quorum.fraction);
}

/** A tally with `M` replaced by the smallest yes count that carries the conditions reading it. */
function resolved(
	tally: Tally,
	conditions: readonly Condition[],
	population: Population,
): Counted | undefined {
	if (tally.for !== "M") return { ...tally, for: tally.for };
	const yes = smallestYes(conditions, tally, population);
	return yes === undefined ? undefined : { ...tally, for: yes };
}

export function outcomeOf(
	rule: Rule,
	tallies: Tallies,
	population: Population,
	casting?: Casting,
): Outcome {
	const needs = needsOf(rule, population);
	if (needs.present && !population.present) return unevaluable("no-attendance");
	if (needs.members && !population.members) return unevaluable("no-members");
	if (rule.quorum !== undefined && "meeting" in rule.quorum) {
		if (population.meetingQuorum === undefined)
			return unevaluable("no-attendance");
	}
	const quorum = quorumOf(rule, population);
	const presumed = rule.quorum?.presumed === true;
	const belowQuorum = quorum !== undefined && !quorate(quorum, population);
	if (belowQuorum && !presumed) return unevaluable("quorum");

	const byHeads = rule.conditions.filter((condition) => !isWeighted(condition));
	const byWeight = rule.conditions.filter(isWeighted);
	if (byWeight.length > 0 && tallies.weighted === undefined) {
		return unevaluable("weighted-votes");
	}
	const heads = resolved(tallies.heads, byHeads, population);
	const weighted =
		tallies.weighted === undefined
			? undefined
			: resolved(tallies.weighted, byWeight, population);
	if (
		heads === undefined ||
		(tallies.weighted !== undefined && weighted === undefined)
	) {
		return unevaluable("placeholder");
	}
	const tallyFor = (condition: Condition) =>
		isWeighted(condition) ? weighted! : heads;
	const placeholderOf = (condition: Condition) =>
		(isWeighted(condition) ? tallies.weighted! : tallies.heads).for === "M";
	const failing = rule.conditions.filter(
		(condition) => !holds(condition, tallyFor(condition), population),
	);
	// A limit on the votes cast depends on the yes count, which `M` does not record.
	if (
		failing.some(
			(condition) =>
				condition.kind === "abstentions" &&
				condition.of === "cast" &&
				placeholderOf(condition),
		)
	) {
		return unevaluable("placeholder");
	}

	let accepted = failing.length === 0;
	// A tie in the tally the first share condition reads, with a casting vote: `against` declines, `for` lets
	// that condition hold while the others are still checked. Without one, a tie has no outcome when the
	// casting vote could still carry the motion.
	const first = rule.conditions.find((condition) => condition.kind === "share");
	if (
		rule.tie === "chair" &&
		first !== undefined &&
		!placeholderOf(first) &&
		tallyFor(first).for === tallyFor(first).against
	) {
		const carried = failing.every((condition) => condition === first);
		if (casting === undefined && carried) return unevaluable("casting");
		accepted = casting === "for" && carried;
	}
	return {
		status: accepted ? "accepted" : "declined",
		yes: heads.for,
		...(weighted === undefined ? {} : { weightedYes: weighted.for }),
		...(belowQuorum ? { belowQuorum: true as const } : {}),
	};
}
