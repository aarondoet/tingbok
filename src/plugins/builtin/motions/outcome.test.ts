import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { legacyToRule } from "./category.ts";
import {
	outcomeOf,
	type Population,
	smallestYes,
	type Tally,
} from "./outcome.ts";

/** A category rule as stored before conditions; these tests read it in the current shape. */
type Rule = Parameters<typeof legacyToRule>[0];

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

const outcome = (r: Rule, votes: Tally, population: Population) =>
	outcomeOf(legacyToRule(r), { heads: votes }, population);

const statusOf = (r: Rule, votes: string, population: Population = {}) => {
	const found = outcome(r, tally(votes), population);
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
		expect(outcome(rule(), tally("M/0/1"), {})).toEqual({
			status: "accepted",
			yes: 1,
		});
		expect(outcome(rule(), tally("M/4/1"), {})).toMatchObject({ yes: 5 });
		expect(
			outcome(
				rule({ basis: "present", threshold: { num: 2, den: 3 } }),
				tally("M/0/0"),
				{ present: 9 },
			),
		).toMatchObject({ yes: 6 });
		expect(
			outcome(rule({ basis: "members" }), tally("M/0/0"), { members: 10 }),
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

	it("never turns an accepted M into declined with a larger count", async () => {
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
		await fc.assert(
			fc.property(
				rules,
				fc.nat(20),
				fc.nat(20),
				fc.nat(40),
				fc.integer({ min: 1, max: 40 }),
				fc.integer({ min: 1, max: 40 }),
				(r, against, abstain, more, present, members) => {
					const population = { present, members };
					const marked = outcome(r, { for: "M", against, abstain }, population);
					if (marked.status !== "accepted") return;
					const counted = outcome(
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
		const conditionsOf = (r: Rule) => legacyToRule(r).conditions;
		expect(
			smallestYes(conditionsOf(rule()), { against: 7, abstain: 0 }, {}),
		).toBe(8);
		expect(
			smallestYes(
				conditionsOf(rule({ basis: "present" })),
				{ against: 0, abstain: 0 },
				{
					present: 0,
				},
			),
		).toBeUndefined();
	});
});

describe("outcomeOf with conditions", () => {
	type Current = Parameters<typeof outcomeOf>[0];
	const majority = {
		kind: "share",
		basis: "cast",
		threshold: { num: 1, den: 2, strict: true },
		abstentions: "ignore",
	} as const;
	const weightedMajority = { ...majority, weighted: true } as const;
	const judge = (
		r: Current,
		heads: string,
		population: Population = {},
		options: { weighted?: string; casting?: "for" | "against" } = {},
	) => {
		const found = outcomeOf(
			r,
			{
				heads: tally(heads),
				...(options.weighted === undefined
					? {}
					: { weighted: tally(options.weighted) }),
			},
			population,
			options.casting,
		);
		return found.status ?? found.reason;
	};

	it("requires every condition: a majority and a least number of yes votes", () => {
		const r: Current = {
			conditions: [majority, { kind: "count", min: 3 }],
		};
		expect(judge(r, "3/1/0")).toBe("accepted");
		expect(judge(r, "2/1/0")).toBe("declined");
		expect(outcomeOf(r, { heads: tally("M/0/0") }, {})).toMatchObject({
			status: "accepted",
			yes: 3,
		});
	});

	it("reads weighted conditions from the weighted tally and the weighted bases", () => {
		// Two thirds of the votes cast by heads, and more than half of all shares.
		const r: Current = {
			conditions: [
				{ ...majority, threshold: { num: 2, den: 3 } },
				{ ...weightedMajority, basis: "members" },
			],
		};
		const population = { members: 10, membersWeight: 1000 };
		expect(judge(r, "6/3/0", population, { weighted: "501/400/99" })).toBe(
			"accepted",
		);
		expect(judge(r, "6/3/0", population, { weighted: "500/400/100" })).toBe(
			"declined",
		);
		expect(judge(r, "6/3/0", population)).toBe("weighted-votes");
		expect(
			outcomeOf(
				r,
				{ heads: tally("6/3/0"), weighted: tally("M/400/0") },
				population,
			),
		).toEqual({ status: "accepted", yes: 6, weightedYes: 501 });
		expect(
			judge(
				{ conditions: [{ ...weightedMajority, basis: "present" }] },
				"1/0/0",
				{ present: 2, presentWeight: 10 },
				{ weighted: "6/4/0" },
			),
		).toBe("accepted");
		// The weighted M is not satisfiable: no outcome.
		expect(
			judge(
				{
					conditions: [
						{
							...weightedMajority,
							threshold: { num: 1, den: 1, strict: true },
						},
					],
				},
				"1/0/0",
				{},
				{ weighted: "M/0/0" },
			),
		).toBe("placeholder");
	});

	it("limits abstentions by weight", () => {
		const r: Current = {
			conditions: [
				majority,
				{
					kind: "abstentions",
					max: { num: 1, den: 4 },
					of: "present",
					weighted: true,
				},
			],
		};
		const population = { present: 4, presentWeight: 100 };
		expect(judge(r, "3/0/1", population, { weighted: "70/0/25" })).toBe(
			"accepted",
		);
		expect(judge(r, "3/0/1", population, { weighted: "70/0/26" })).toBe(
			"declined",
		);
		expect(
			judge(
				{
					conditions: [
						{ kind: "count", min: 2, weighted: true },
						{
							kind: "abstentions",
							max: { num: 1, den: 2 },
							of: "cast",
							weighted: true,
						},
					],
				},
				"1/0/0",
				{},
				{ weighted: "M/0/9" },
			),
		).toBe("placeholder");
	});

	describe("the quorum", () => {
		const own = (quorum: NonNullable<Current["quorum"]>): Current => ({
			conditions: [majority],
			quorum,
		});

		it("takes a fraction of all members, by heads or by weight", () => {
			const half = { num: 1, den: 2, strict: true };
			expect(
				judge(own({ fraction: half }), "3/0/0", { present: 6, members: 10 }),
			).toBe("accepted");
			expect(
				judge(own({ fraction: half }), "3/0/0", { present: 5, members: 10 }),
			).toBe("quorum");
			expect(judge(own({ fraction: half }), "3/0/0", { present: 5 })).toBe(
				"no-members",
			);
			const byWeight = own({ min: 2, fraction: half, weighted: true });
			const population = { present: 5, members: 10, membersWeight: 100 };
			expect(
				judge(byWeight, "3/0/0", { ...population, presentWeight: 51 }),
			).toBe("accepted");
			expect(
				judge(byWeight, "3/0/0", { ...population, presentWeight: 50 }),
			).toBe("quorum");
			expect(
				judge(byWeight, "3/0/0", {
					...population,
					present: 1,
					presentWeight: 90,
				}),
			).toBe("quorum");
		});

		it("uses the meeting type's quorum, none when it sets none, and none known without attendance", () => {
			const meeting = own({ meeting: true });
			const quorum = { min: 4 };
			expect(
				judge(meeting, "3/0/0", { present: 4, meetingQuorum: quorum }),
			).toBe("accepted");
			expect(
				judge(meeting, "3/0/0", { present: 3, meetingQuorum: quorum }),
			).toBe("quorum");
			expect(judge(meeting, "3/0/0", { present: 1, meetingQuorum: null })).toBe(
				"accepted",
			);
			expect(judge(meeting, "3/0/0", { present: 1 })).toBe("no-attendance");
			expect(
				judge(meeting, "3/0/0", {
					present: 1,
					meetingQuorum: { fraction: { num: 1, den: 2 } },
				}),
			).toBe("no-members");
		});

		it("decides below a presumed quorum, with a warning", () => {
			expect(
				outcomeOf(
					own({ min: 5, presumed: true }),
					{ heads: tally("3/0/0") },
					{ present: 4 },
				),
			).toEqual({ status: "accepted", yes: 3, belowQuorum: true });
			expect(
				outcomeOf(
					own({ meeting: true, presumed: true }),
					{ heads: tally("3/0/0") },
					{ present: 4, meetingQuorum: { min: 3 } },
				),
			).toEqual({ status: "accepted", yes: 3 });
		});
	});

	describe("a tie", () => {
		const chair: Current = { conditions: [majority], tie: "chair" };

		it("is declined without a casting vote, as before", () => {
			expect(judge({ conditions: [majority] }, "3/3/0")).toBe("declined");
			expect(
				judge(
					{ conditions: [majority], tie: "declined" },
					"3/3/0",
					{},
					{
						casting: "for",
					},
				),
			).toBe("declined");
		});

		it("is decided by the chair's casting vote, and waits for one", () => {
			expect(judge(chair, "3/3/0", {}, { casting: "for" })).toBe("accepted");
			expect(judge(chair, "3/3/0", {}, { casting: "against" })).toBe(
				"declined",
			);
			expect(judge(chair, "3/3/0")).toBe("casting");
			// No tie: the casting vote does not count.
			expect(judge(chair, "4/3/0", {}, { casting: "against" })).toBe(
				"accepted",
			);
			expect(judge(chair, "2/3/0", {}, { casting: "for" })).toBe("declined");
			expect(judge(chair, "M/0/0")).toBe("accepted");
		});

		it("still checks the other conditions, and needs no casting vote that could not carry the motion", () => {
			const r: Current = {
				conditions: [majority, { kind: "count", min: 4 }],
				tie: "chair",
			};
			expect(judge(r, "3/3/0")).toBe("declined");
			expect(judge(r, "3/3/0", {}, { casting: "for" })).toBe("declined");
			expect(judge(r, "4/4/0", {}, { casting: "for" })).toBe("accepted");
			// The first condition holds on a tie ("at least half"); the casting vote still decides.
			const atLeast: Current = {
				conditions: [{ ...majority, threshold: { num: 1, den: 2 } }],
				tie: "chair",
			};
			expect(judge(atLeast, "3/3/0")).toBe("casting");
			expect(judge(atLeast, "3/3/0", {}, { casting: "against" })).toBe(
				"declined",
			);
		});

		it("is read in the weighted tally when the first share condition is weighted", () => {
			const r: Current = { conditions: [weightedMajority], tie: "chair" };
			expect(judge(r, "3/2/0", {}, { weighted: "50/50/0" })).toBe("casting");
			expect(
				judge(r, "3/2/0", {}, { weighted: "50/50/0", casting: "for" }),
			).toBe("accepted");
			expect(
				judge(
					{ conditions: [{ kind: "count", min: 1 }], tie: "chair" },
					"1/1/0",
				),
			).toBe("accepted");
		});
	});
});
