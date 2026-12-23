/*
 * The category form's draft: every number and choice as the inputs hold them, and back to the stored shape,
 * which the schema then checks. Pure.
 */
import * as v from "valibot";
import {
	type Abstentions,
	type Basis,
	categoriesSchema,
	type Category,
	type Condition,
} from "./category.ts";

export const CONDITION_KINDS = ["share", "count", "abstentions"] as const;

export type ConditionKind = (typeof CONDITION_KINDS)[number];

/** One condition as the inputs hold it; a kind reads only its own fields. */
export interface ConditionDraft {
	kind: ConditionKind;
	/** The basis of a share, the population of a limit on abstentions. */
	basis: Basis;
	num: string;
	den: string;
	strict: boolean;
	abstentions: Abstentions;
	/** The least number of yes votes. */
	min: string;
	weighted: boolean;
}

export const QUORUM_KINDS = ["none", "own", "meeting"] as const;

export interface CategoryDraft {
	key: string;
	label: string;
	conditions: ConditionDraft[];
	quorum: (typeof QUORUM_KINDS)[number];
	/** Empty for no least number. */
	quorumMin: string;
	/** Both empty for no fraction of all members. */
	quorumNum: string;
	quorumDen: string;
	quorumStrict: boolean;
	quorumWeighted: boolean;
	presumed: boolean;
	casting: boolean;
	autoApply: boolean;
	allowMajorityPlaceholder: boolean;
}

/** A new condition of a kind: a simple majority of the votes cast, one yes vote, at most half abstentions. */
export const emptyCondition = (
	kind: ConditionKind = "share",
): ConditionDraft => ({
	kind,
	basis: "cast",
	num: "1",
	den: "2",
	strict: kind === "share",
	abstentions: "ignore",
	min: "1",
	weighted: false,
});

/** A simple majority of the votes cast, as a new category starts. */
export const emptyDraft = (): CategoryDraft => ({
	key: "",
	label: "",
	conditions: [emptyCondition()],
	quorum: "none",
	quorumMin: "",
	quorumNum: "",
	quorumDen: "",
	quorumStrict: false,
	quorumWeighted: false,
	presumed: false,
	casting: false,
	autoApply: false,
	allowMajorityPlaceholder: false,
});

function conditionDraftOf(condition: Condition): ConditionDraft {
	const base = {
		...emptyCondition(condition.kind),
		weighted: condition.weighted === true,
	};
	if (condition.kind === "count")
		return { ...base, min: String(condition.min) };
	const fraction =
		condition.kind === "share" ? condition.threshold : condition.max;
	return {
		...base,
		basis: condition.kind === "share" ? condition.basis : condition.of,
		num: String(fraction.num),
		den: String(fraction.den),
		strict: fraction.strict === true,
		...(condition.kind === "share"
			? { abstentions: condition.abstentions }
			: {}),
	};
}

export function draftOf({
	key,
	label,
	rule,
	autoApply,
	allowMajorityPlaceholder,
}: Category): CategoryDraft {
	const quorum = rule.quorum;
	const own =
		quorum !== undefined && !("meeting" in quorum) ? quorum : undefined;
	return {
		...emptyDraft(),
		key,
		label,
		conditions: rule.conditions.map(conditionDraftOf),
		quorum:
			quorum === undefined ? "none" : own === undefined ? "meeting" : "own",
		quorumMin: own?.min === undefined ? "" : String(own.min),
		quorumNum: own?.fraction === undefined ? "" : String(own.fraction.num),
		quorumDen: own?.fraction === undefined ? "" : String(own.fraction.den),
		quorumStrict: own?.fraction?.strict === true,
		quorumWeighted: own?.weighted === true,
		presumed: quorum?.presumed === true,
		casting: rule.tie === "chair",
		autoApply,
		allowMajorityPlaceholder: allowMajorityPlaceholder === true,
	};
}

/** A typed number; an empty or unreadable one is left for the schema to refuse. */
const numberOf = (text: string) => (text.trim() === "" ? NaN : Number(text));

const fractionOf = (num: string, den: string, strict: boolean) => ({
	num: numberOf(num),
	den: numberOf(den),
	strict,
});

const weightedOf = (draft: { weighted: boolean }) =>
	draft.weighted ? { weighted: true } : {};

function conditionOf(draft: ConditionDraft) {
	if (draft.kind === "count") {
		return { kind: "count", min: numberOf(draft.min), ...weightedOf(draft) };
	}
	const fraction = fractionOf(draft.num, draft.den, draft.strict);
	return draft.kind === "share"
		? {
				kind: "share",
				basis: draft.basis,
				threshold: fraction,
				abstentions: draft.abstentions,
				...weightedOf(draft),
			}
		: {
				kind: "abstentions",
				max: fraction,
				of: draft.basis,
				...weightedOf(draft),
			};
}

function quorumOf(draft: CategoryDraft) {
	const presumed = draft.presumed ? { presumed: true } : {};
	if (draft.quorum === "meeting") return { meeting: true, ...presumed };
	const fraction =
		draft.quorumNum.trim() === "" && draft.quorumDen.trim() === ""
			? {}
			: {
					fraction: fractionOf(
						draft.quorumNum,
						draft.quorumDen,
						draft.quorumStrict,
					),
				};
	return {
		...(draft.quorumMin.trim() === ""
			? {}
			: { min: numberOf(draft.quorumMin) }),
		...fraction,
		...(draft.quorumWeighted && "fraction" in fraction
			? { weighted: true }
			: {}),
		...presumed,
	};
}

const categoryOf = (draft: CategoryDraft) => ({
	key: draft.key.trim(),
	label: draft.label,
	rule: {
		conditions: draft.conditions.map(conditionOf),
		...(draft.quorum === "none" ? {} : { quorum: quorumOf(draft) }),
		...(draft.casting ? { tie: "chair" } : {}),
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
