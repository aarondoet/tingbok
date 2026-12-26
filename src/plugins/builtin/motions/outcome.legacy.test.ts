/*
 * Old categories keep their results: the outcome function before conditions, kept here as the reference,
 * against the current one on the same rule read in the current shape (`legacyToRule`).
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { legacyToRule } from "./category.ts";
import { outcomeOf, type Tally } from "./outcome.ts";

type Rule = Parameters<typeof legacyToRule>[0];
type Population = { present?: number; members?: number };
type Fraction = { num: number; den: number; strict?: boolean | undefined };

function reaches(part: number, whole: number, fraction: Fraction): boolean {
	if (whole === 0) return false;
	const left = part * fraction.den;
	const right = fraction.num * whole;
	return fraction.strict ? left > right : left >= right;
}

function within(part: number, whole: number, fraction: Fraction): boolean {
	const left = part * fraction.den;
	const right = fraction.num * whole;
	return fraction.strict ? left < right : left <= right;
}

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

function legacySmallestYes(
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

/** The outcome function of the categories before conditions, as it was. */
function legacyOutcome(rule: Rule, tally: Tally, population: Population) {
	const of = rule.maxAbstention && (rule.maxAbstention.of ?? "cast");
	const needsPresent =
		rule.basis === "present" || of === "present" || rule.quorum !== undefined;
	if (needsPresent && !population.present) return { reason: "no-attendance" };
	if ((rule.basis === "members" || of === "members") && !population.members) {
		return { reason: "no-members" };
	}
	if (rule.quorum !== undefined && population.present! < rule.quorum.min) {
		return { reason: "quorum" };
	}
	const placeholder = tally.for === "M";
	const yes =
		tally.for === "M" ? legacySmallestYes(rule, tally, population) : tally.for;
	if (yes === undefined) return { reason: "placeholder" };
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
	if (limited && placeholder && of === "cast") return { reason: "placeholder" };
	return { status: accepted && !limited ? "accepted" : "declined", yes };
}

const fraction = fc
	.tuple(fc.nat(6), fc.integer({ min: 1, max: 6 }), fc.boolean())
	.map(([num, den, strict]) => ({ num: Math.min(num, den), den, strict }));
const basis = fc.constantFrom("cast", "present", "members");
const legacyRules = fc.record(
	{
		basis,
		threshold: fraction,
		abstentions: fc.constantFrom("ignore", "against"),
		maxAbstention: fc.oneof(
			fc.constant(undefined),
			fc
				.tuple(fraction, fc.option(basis, { nil: undefined }))
				.map(([f, of]) => (of === undefined ? f : { ...f, of })),
		),
		quorum: fc.option(
			fc.nat(30).map((min) => ({ min })),
			{ nil: undefined },
		),
	},
	{ requiredKeys: ["basis", "threshold", "abstentions"] },
) as fc.Arbitrary<Rule>;
const tallies = fc.record({
	for: fc.oneof(fc.constant("M" as const), fc.nat(40)),
	against: fc.nat(40),
	abstain: fc.nat(40),
});
const populations = fc.record(
	{ present: fc.nat(40), members: fc.nat(40) },
	{ requiredKeys: [] },
);

describe("an old category", () => {
	it("gives the same outcome in the current shape as before", async () => {
		await fc.assert(
			fc.property(
				legacyRules,
				tallies,
				populations,
				(rule, tally, population) => {
					const before = legacyOutcome(rule, tally, population);
					const now = outcomeOf(
						legacyToRule(rule),
						{ heads: tally },
						population,
					);
					expect(
						now.status === undefined ? { reason: now.reason } : now,
					).toEqual(before);
				},
			),
			{ numRuns: 2000, seed: 20261223 },
		);
	});
});
