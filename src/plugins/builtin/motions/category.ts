/*
 * The vote categories of `builtin:motions`: how the yes votes of a motion are judged. Admins define them in
 * the plugin's settings. Pure.
 */
import * as v from "valibot";

/** What the yes votes are compared with: the votes cast, the members present or all members. */
export const BASES = ["cast", "present", "members"] as const;

export type Basis = (typeof BASES)[number];

export const ABSTENTIONS = ["ignore", "against"] as const;

const count = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000));
const positive = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000));

const fraction = {
	num: count,
	den: positive,
	/** The fraction must be exceeded ("more than"), not only reached ("at least"). */
	strict: v.optional(v.boolean()),
};

const atMostOne = (value: { num: number; den: number }) => value.num <= value.den;

export const categorySchema = v.object({
	key: v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9-]{0,39}$/)),
	label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
	rule: v.object({
		basis: v.picklist(BASES),
		threshold: v.pipe(v.object(fraction), v.check(atMostOne, "fraction")),
		abstentions: v.picklist(ABSTENTIONS),
		maxAbstention: v.optional(
			v.pipe(
				v.object({ ...fraction, of: v.optional(v.picklist(BASES)) }),
				v.check(atMostOne, "fraction"),
			),
		),
		/** The least number of members present. */
		quorum: v.optional(v.object({ min: count })),
	}),
	autoApply: v.boolean(),
	allowMajorityPlaceholder: v.optional(v.boolean()),
});

export type Category = v.InferOutput<typeof categorySchema>;

export type Rule = Category["rule"];

/** The list the settings hold: at most one category per key. */
export const categoriesSchema = v.pipe(
	v.array(categorySchema),
	v.maxLength(50),
	v.check(
		(list) => new Set(list.map((entry) => entry.key)).size === list.length,
		"duplicate",
	),
);

/** Which head counts a rule reads. */
export function populationsOf(rule: Rule): { present: boolean; members: boolean } {
	const of = rule.maxAbstention && (rule.maxAbstention.of ?? "cast");
	return {
		present: rule.basis === "present" || of === "present" || rule.quorum !== undefined,
		members: rule.basis === "members" || of === "members",
	};
}

/** A motion's effective category: its own, else its meeting type's default. */
export function effectiveCategory(
	explicit: string | undefined,
	typeDefault: string | undefined,
): { key: string; isDefault: boolean } | undefined {
	if (explicit !== undefined) return { key: explicit, isDefault: false };
	return typeDefault === undefined || typeDefault === ""
		? undefined
		: { key: typeDefault, isDefault: true };
}
