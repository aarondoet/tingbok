/*
 * The category form's draft: every number and choice as the inputs hold them, and back to the stored shape,
 * which the schema then checks. Pure.
 */
import * as v from "valibot";
import { type Basis, categoriesSchema, type Category } from "./category.ts";

export interface CategoryDraft {
	key: string;
	label: string;
	basis: Basis;
	num: string;
	den: string;
	strict: boolean;
	abstentions: "ignore" | "against";
	limit: boolean;
	limitNum: string;
	limitDen: string;
	limitStrict: boolean;
	limitOf: Basis;
	/** Empty for no quorum. */
	quorum: string;
	autoApply: boolean;
	allowMajorityPlaceholder: boolean;
}

/** A simple majority of the votes cast, as a new category starts. */
export const emptyDraft = (): CategoryDraft => ({
	key: "",
	label: "",
	basis: "cast",
	num: "1",
	den: "2",
	strict: true,
	abstentions: "ignore",
	limit: false,
	limitNum: "1",
	limitDen: "2",
	limitStrict: false,
	limitOf: "cast",
	quorum: "",
	autoApply: false,
	allowMajorityPlaceholder: false,
});

export function draftOf({
	key,
	label,
	rule,
	autoApply,
	allowMajorityPlaceholder,
}: Category): CategoryDraft {
	const { threshold, maxAbstention } = rule;
	return {
		...emptyDraft(),
		key,
		label,
		basis: rule.basis,
		num: String(threshold.num),
		den: String(threshold.den),
		strict: threshold.strict === true,
		abstentions: rule.abstentions,
		...(maxAbstention === undefined
			? {}
			: {
					limit: true,
					limitNum: String(maxAbstention.num),
					limitDen: String(maxAbstention.den),
					limitStrict: maxAbstention.strict === true,
					limitOf: maxAbstention.of ?? "cast",
				}),
		quorum: rule.quorum === undefined ? "" : String(rule.quorum.min),
		autoApply,
		allowMajorityPlaceholder: allowMajorityPlaceholder === true,
	};
}

/** A typed number; an empty or unreadable one is left for the schema to refuse. */
const numberOf = (text: string) => (text.trim() === "" ? NaN : Number(text));

const categoryOf = (draft: CategoryDraft) => ({
	key: draft.key.trim(),
	label: draft.label,
	rule: {
		basis: draft.basis,
		threshold: {
			num: numberOf(draft.num),
			den: numberOf(draft.den),
			strict: draft.strict,
		},
		abstentions: draft.abstentions,
		...(draft.limit
			? {
					maxAbstention: {
						num: numberOf(draft.limitNum),
						den: numberOf(draft.limitDen),
						strict: draft.limitStrict,
						of: draft.limitOf,
					},
				}
			: {}),
		...(String(draft.quorum ?? "").trim() === ""
			? {}
			: { quorum: { min: numberOf(String(draft.quorum)) } }),
	},
	autoApply: draft.autoApply,
	allowMajorityPlaceholder: draft.allowMajorityPlaceholder,
});

/** The categories the drafts describe; or the places (from 1) of those that are not valid. */
export function categoriesOf(
	drafts: readonly CategoryDraft[],
): { categories: Category[] } | { invalid: number[] } {
	const parsed = v.safeParse(categoriesSchema, drafts.map(categoryOf));
	if (parsed.success) return { categories: parsed.output };
	const places = parsed.issues.map((issue) => {
		const index = issue.path?.[0]?.key;
		return typeof index === "number" ? index + 1 : 0;
	});
	return { invalid: [...new Set(places)] };
}
