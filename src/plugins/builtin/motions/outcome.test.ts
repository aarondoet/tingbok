import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Rule } from "./category.ts";
import {
	outcomeOf,
	type Population,
	smallestYes,
	type Tally,
} from "./outcome.ts";

const rule = (over: Partial<Rule> = {}): Rule => ({
	basis: "cast",
	threshold: { num: 1, den: 2, strict: true },
	abstentions: "ignore",
	...over,
});

const tally = (text: string): Tally => {
	const [yes, against, abstain] = text.split("/") as [string, string, string];
	return {
		for: yes === "M" ? "M" : Number(yes),
		against: Number(against),
		abstain: Number(abstain),
	};
};

const statusOf = (r: Rule, votes: string, population: Population = {}) => {
	const found = outcomeOf(r, tally(votes), population);
	return found.status ?? found.reason;
};

const twoThirds = rule({
	threshold: { num: 2, den: 3 },
	maxAbstention: { num: 1, den: 2 },
});

describe("outcomeOf", () => {
	it.each([
		// At least against more than, with exact ties.
		[rule({ threshold: { num: 1, den: 2 } }), "3/3/0", "accepted"],
		[rule(), "3/3/0", "declined"],
		[rule(), "4/3/0", "accepted"],
		[rule({ threshold: { num: 2, den: 3 } }), "2/1/0", "accepted"],
		[
			rule({ threshold: { num: 2, den: 3, strict: true } }),
			"2/1/0",
			"declined",
		],
		// Abstentions.
		[rule(), "3/2/5", "accepted"],
		[rule({ abstentions: "against" }), "3/2/5", "declined"],
		[rule(), "0/0/5", "declined"],
		[rule({ threshold: { num: 0, den: 1 } }), "0/0/0", "declined"],
		// The two-thirds category.
		[twoThirds, "6/3/4", "accepted"],
		[twoThirds, "6/3/9", "accepted"],
		[twoThirds, "6/3/10", "declined"],
		[
			rule({
				threshold: { num: 2, den: 3 },
				maxAbstention: { num: 1, den: 2, strict: true },
			}),
			"6/3/9",
			"declined",
		],
	] as const)("%o %s is %s", (r, votes, expected) => {
		expect(statusOf(r, votes)).toBe(expected);
	});

	it("takes the head counts of its basis", () => {
		const present = rule({ basis: "present" });
		expect(statusOf(present, "4/0/0", { present: 7 })).toBe("accepted");
		expect(statusOf(present, "4/0/0", { present: 8 })).toBe("declined");
		expect(statusOf(present, "4/0/0")).toBe("no-attendance");
		expect(statusOf(present, "4/0/0", { present: 0 })).toBe("no-attendance");
		const members = rule({ basis: "members" });
		expect(statusOf(members, "4/0/0", { members: 7 })).toBe("accepted");
		expect(statusOf(members, "4/0/0", { present: 4 })).toBe("no-members");
	});

	it("limits abstentions against the named population", () => {
		const limit = (of: "present" | "members") =>
			rule({ maxAbstention: { num: 1, den: 4, of } });
		expect(statusOf(limit("present"), "5/0/2", { present: 8 })).toBe(
			"accepted",
		);
		expect(statusOf(limit("present"), "5/0/3", { present: 8 })).toBe(
			"declined",
		);
		expect(statusOf(limit("present"), "5/0/0")).toBe("no-attendance");
		expect(statusOf(limit("members"), "5/0/3", { members: 12 })).toBe(
			"accepted",
		);
		expect(statusOf(limit("members"), "5/0/0")).toBe("no-members");
	});

	it("gives no outcome without a quorum", () => {
		const quorate = rule({ quorum: { min: 5 } });
		expect(statusOf(quorate, "3/0/0", { present: 5 })).toBe("accepted");
		expect(statusOf(quorate, "3/0/0", { present: 4 })).toBe("quorum");
		expect(statusOf(quorate, "3/0/0")).toBe("no-attendance");
	});

	it("replaces M by the smallest yes count of the threshold", () => {
		expect(outcomeOf(rule(), tally("M/0/1"), {})).toEqual({
			status: "accepted",
			yes: 1,
		});
		expect(outcomeOf(rule(), tally("M/4/1"), {})).toMatchObject({ yes: 5 });
		expect(
			outcomeOf(
				rule({ basis: "present", threshold: { num: 2, den: 3 } }),
				tally("M/0/0"),
				{ present: 9 },
			),
		).toMatchObject({ yes: 6 });
		expect(
			outcomeOf(rule({ basis: "members" }), tally("M/0/0"), { members: 10 }),
		).toMatchObject({ yes: 6 });
	});

	it("never declines because of M", () => {
		// No yes count can exceed all.
		const all = rule({ threshold: { num: 1, den: 1, strict: true } });
		expect(statusOf(all, "M/0/0")).toBe("placeholder");
		expect(
			statusOf({ ...all, basis: "present" }, "M/0/0", { present: 3 }),
		).toBe("placeholder");
		// More yes votes could bring the abstentions within the limit.
		expect(statusOf(twoThirds, "M/0/10")).toBe("placeholder");
		// A limit on the members present does not depend on the yes count.
		expect(
			statusOf(
				rule({ maxAbstention: { num: 1, den: 2, of: "present" } }),
				"M/0/3",
				{
					present: 4,
				},
			),
		).toBe("declined");
	});

	it("never turns an accepted M into declined with a larger count", () => {
		const fraction = fc
			.tuple(fc.nat(5), fc.integer({ min: 1, max: 5 }), fc.boolean())
			.map(([num, den, strict]) => ({ num: Math.min(num, den), den, strict }));
		const basis = fc.constantFrom("cast", "present", "members");
		const rules = fc.record({
			basis,
			threshold: fraction,
			abstentions: fc.constantFrom("ignore", "against"),
			maxAbstention: fc.option(
				fc.tuple(fraction, basis).map(([f, of]) => ({ ...f, of })),
				{ nil: undefined },
			),
		}) as fc.Arbitrary<Rule>;
		fc.assert(
			fc.property(
				rules,
				fc.nat(20),
				fc.nat(20),
				fc.nat(40),
				fc.integer({ min: 1, max: 40 }),
				fc.integer({ min: 1, max: 40 }),
				(r, against, abstain, more, present, members) => {
					const population = { present, members };
					const marked = outcomeOf(
						r,
						{ for: "M", against, abstain },
						population,
					);
					if (marked.status !== "accepted") return;
					const counted = outcomeOf(
						r,
						{ for: marked.yes + more, against, abstain },
						population,
					);
					expect(counted.status).toBe("accepted");
				},
			),
		);
	});

	it("finds the smallest count that reaches the threshold", () => {
		expect(smallestYes(rule(), { against: 7, abstain: 0 }, {})).toBe(8);
		expect(
			smallestYes(
				rule({ basis: "present" }),
				{ against: 0, abstain: 0 },
				{
					present: 0,
				},
			),
		).toBeUndefined();
	});
});
