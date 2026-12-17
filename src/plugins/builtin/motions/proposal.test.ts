import { describe, expect, it } from "vitest";
import type { Category } from "./category.ts";
import { type ProposalFacts, proposalOf } from "./proposal.ts";

const simple: Category = {
	key: "simple",
	label: "Simple majority",
	rule: {
		basis: "cast",
		threshold: { num: 1, den: 2, strict: true },
		abstentions: "ignore",
	},
	autoApply: false,
	allowMajorityPlaceholder: true,
};
const strictOnly: Category = {
	...simple,
	key: "counted",
	allowMajorityPlaceholder: false,
};

const facts = (over: Partial<ProposalFacts> = {}): ProposalFacts => ({
	categories: [simple, strictOnly],
	type: { allowMajorityPlaceholder: true },
	population: {},
	isGuest: (name) => name === "gus",
	...over,
});

describe("proposalOf", () => {
	it("proposes nothing without votes or without a category", () => {
		expect(proposalOf({}, facts())).toEqual({});
		expect(proposalOf({ votes: "2/1/0" }, facts())).toEqual({
			tally: { for: 2, against: 1, abstain: 0 },
		});
		expect(proposalOf({ category: "simple" }, facts())).toEqual({
			category: {
				key: "simple",
				label: "Simple majority",
				isDefault: false,
			},
		});
	});

	it("judges the votes under the type's default category, without the guests", () => {
		expect(
			proposalOf(
				{ votes: { for: ["anna", "gus"], against: ["bea"] } },
				facts({
					type: { defaultCategory: "simple", allowMajorityPlaceholder: false },
				}),
			),
		).toEqual({
			category: { key: "simple", label: "Simple majority", isDefault: true },
			tally: { for: 1, against: 1, abstain: 0 },
			outcome: { status: "declined", yes: 1 },
		});
	});

	it("names a category that the instance does not have", () => {
		expect(proposalOf({ votes: "2/0/0", category: "gone" }, facts())).toEqual({
			category: { key: "gone", isDefault: false },
			tally: { for: 2, against: 0, abstain: 0 },
			outcome: { status: undefined, reason: "unknown-category" },
		});
	});

	it.each([
		[true, true, "accepted"],
		[true, false, undefined],
		[false, true, undefined],
		[false, false, undefined],
	])(
		"reads M when the type (%s) and the category (%s) both allow it",
		(type, category, status) => {
			const { outcome } = proposalOf(
				{ votes: "M/0/1", category: category ? "simple" : "counted" },
				facts({ type: { allowMajorityPlaceholder: type } }),
			);
			expect(outcome).toMatchObject(
				status === undefined
					? { reason: "placeholder-not-allowed" }
					: { status },
			);
		},
	);

	it("refuses M anywhere but first", () => {
		expect(
			proposalOf({ votes: "1/M/0", category: "simple" }, facts()).outcome,
		).toEqual({ status: undefined, reason: "placeholder-not-allowed" });
		expect(
			proposalOf({ votes: { for: "M" }, category: "simple" }, facts()).outcome,
		).toEqual({ status: undefined, reason: "placeholder-not-allowed" });
	});
});
