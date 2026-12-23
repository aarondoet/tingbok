import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	categoriesOf,
	draftOf,
	emptyCondition,
	emptyDraft,
} from "./categories.ts";
import { type Category, categorySchema } from "./category.ts";

const full: Category = {
	key: "two-thirds",
	label: "Two thirds",
	rule: {
		conditions: [
			{
				kind: "share",
				basis: "present",
				threshold: { num: 2, den: 3, strict: false },
				abstentions: "against",
			},
			{
				kind: "abstentions",
				max: { num: 1, den: 2, strict: true },
				of: "members",
				weighted: true,
			},
			{ kind: "count", min: 3, weighted: true },
		],
		quorum: {
			min: 4,
			fraction: { num: 1, den: 2, strict: true },
			weighted: true,
			presumed: true,
		},
		tie: "chair",
	},
	autoApply: true,
	allowMajorityPlaceholder: true,
};

describe("the category drafts", () => {
	it("round-trips a category with every field", () => {
		expect(categoriesOf([draftOf(full)])).toEqual({ categories: [full] });
	});

	it("round-trips the meeting type's quorum and a quorum with a least number only", () => {
		const meeting: Category = {
			...full,
			rule: { ...full.rule, quorum: { meeting: true } },
		};
		expect(categoriesOf([draftOf(meeting)])).toEqual({
			categories: [meeting],
		});
		const least: Category = {
			...full,
			rule: { conditions: full.rule.conditions, quorum: { min: 2 } },
		};
		const draft = { ...draftOf(least), quorumWeighted: true };
		expect(categoriesOf([draft])).toEqual({ categories: [least] });
	});

	it("leaves out the quorum and the tie of a new category", () => {
		const draft = { ...emptyDraft(), key: " simple ", label: "Simple" };
		expect(categoriesOf([draft])).toEqual({
			categories: [
				{
					key: "simple",
					label: "Simple",
					rule: {
						conditions: [
							{
								kind: "share",
								basis: "cast",
								threshold: { num: 1, den: 2, strict: true },
								abstentions: "ignore",
							},
						],
					},
					autoApply: false,
					allowMajorityPlaceholder: false,
				},
			],
		});
		expect(emptyCondition("abstentions")).toMatchObject({ strict: false });
	});

	it("reads a category of the earlier shape as conditions, and saves it in the current one", () => {
		const legacy = v.parse(categorySchema, {
			key: "old",
			label: "Old",
			rule: {
				basis: "members",
				threshold: { num: 2, den: 3 },
				abstentions: "ignore",
				maxAbstention: { num: 1, den: 4 },
				quorum: { min: 5 },
			},
			autoApply: false,
		});
		expect(legacy.rule).toEqual({
			conditions: [
				{
					kind: "share",
					basis: "members",
					threshold: { num: 2, den: 3 },
					abstentions: "ignore",
				},
				{ kind: "abstentions", max: { num: 1, den: 4 }, of: "cast" },
			],
			quorum: { min: 5 },
		});
		expect(categoriesOf([draftOf(legacy)])).toMatchObject({
			categories: [
				{
					rule: {
						conditions: [
							{ kind: "share", basis: "members" },
							{ kind: "abstentions", of: "cast" },
						],
						quorum: { min: 5 },
					},
				},
			],
		});
	});

	it("names the places of the categories that are not valid", () => {
		const valid = draftOf(full);
		const broken = (change: (draft: typeof valid) => void) => {
			const draft = { ...structuredClone(valid), key: "other" };
			change(draft);
			return categoriesOf([valid, draft]);
		};
		expect(broken((draft) => (draft.key = "Not a key"))).toEqual({
			invalid: [2],
		});
		expect(broken((draft) => (draft.conditions[0]!.num = ""))).toEqual({
			invalid: [2],
		});
		expect(broken((draft) => (draft.conditions[2]!.min = "0"))).toEqual({
			invalid: [2],
		});
		expect(broken((draft) => (draft.conditions = []))).toEqual({
			invalid: [2],
		});
		expect(
			broken((draft) => {
				draft.quorumMin = "";
				draft.quorumNum = "";
				draft.quorumDen = "";
			}),
		).toEqual({ invalid: [2] });
		// The same key twice is wrong for the list as a whole.
		expect(categoriesOf([valid, valid])).toEqual({ invalid: [0] });
	});
});

describe("a category the schema refuses as a whole", () => {
	it("is named by no place when the list itself is at fault", () => {
		const draft = { ...emptyDraft(), key: "simple", label: "Simple" };
		const result = categoriesOf(Array.from({ length: 200 }, () => draft));
		expect(result).toEqual({ invalid: [0] });
	});
});
