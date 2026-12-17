import { describe, expect, it } from "vitest";
import { categoriesOf, draftOf, emptyDraft } from "./categories.ts";
import type { Category } from "./category.ts";

const full: Category = {
	key: "two-thirds",
	label: "Two thirds",
	rule: {
		basis: "present",
		threshold: { num: 2, den: 3, strict: false },
		abstentions: "against",
		maxAbstention: { num: 1, den: 2, strict: true, of: "members" },
		quorum: { min: 4 },
	},
	autoApply: true,
	allowMajorityPlaceholder: true,
};

describe("the category drafts", () => {
	it("round-trips a category with every field", () => {
		expect(categoriesOf([draftOf(full)])).toEqual({ categories: [full] });
	});

	it("leaves out the limit and the quorum of a new category", () => {
		const draft = { ...emptyDraft(), key: " simple ", label: "Simple" };
		expect(categoriesOf([draft])).toEqual({
			categories: [
				{
					key: "simple",
					label: "Simple",
					rule: {
						basis: "cast",
						threshold: { num: 1, den: 2, strict: true },
						abstentions: "ignore",
					},
					autoApply: false,
					allowMajorityPlaceholder: false,
				},
			],
		});
		expect(
			draftOf({
				...full,
				rule: { ...full.rule, maxAbstention: { num: 1, den: 2 } },
			}).limitOf,
		).toBe("cast");
	});

	it("names the places of the categories that are not valid", () => {
		const valid = draftOf(full);
		expect(
			categoriesOf([valid, { ...valid, key: "Not a key", num: "" }]),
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
