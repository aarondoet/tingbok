/*
 * The vote categories of `builtin:motions`: how the yes votes of a motion are judged. Admins define them in
 * the plugin's settings. Pure.
 */
import * as v from "valibot";

/** What the yes votes are compared with: the votes cast, the members present or all members. */
export const BASES = ["cast", "present", "members"] as const;

export type Basis = (typeof BASES)[number];

export const ABSTENTIONS = ["ignore", "against"] as const;

export type Abstentions = (typeof ABSTENTIONS)[number];

const count = v.pipe(
	v.number(),
	v.integer(),
	v.minValue(0),
	v.maxValue(100_000),
);
const positive = v.pipe(
	v.number(),
	v.integer(),
	v.minValue(1),
	v.maxValue(100_000),
);

const fractionEntries = {
	num: count,
	den: positive,
	/** The fraction must be exceeded ("more than"), not only reached ("at least"). */
	strict: v.optional(v.boolean()),
};

const fraction = v.pipe(
	v.object(fractionEntries),
	v.check((value) => value.num <= value.den, "fraction"),
);

/** Whether a condition counts vote weights (the weighted tally and weighted bases) instead of heads. */
const weighted = v.optional(v.boolean());

/** The yes votes reach (or exceed) a fraction of a basis. */
const shareCondition = v.object({
	kind: v.literal("share"),
	basis: v.picklist(BASES),
	threshold: fraction,
	abstentions: v.picklist(ABSTENTIONS),
	weighted,
});

/** At least so many yes votes. */
const countCondition = v.object({
	kind: v.literal("count"),
	min: positive,
	weighted,
});

/** The abstentions stay within (or below) a fraction of a basis. */
const abstentionsCondition = v.object({
	kind: v.literal("abstentions"),
	max: fraction,
	of: v.picklist(BASES),
	weighted,
});

export const conditionSchema = v.variant("kind", [
	shareCondition,
	countCondition,
	abstentionsCondition,
]);

export type Condition = v.InferOutput<typeof conditionSchema>;

/** Whether a vote below the quorum still gets its outcome, with a warning and never applied by itself. */
const presumed = v.optional(v.boolean());

/** The meeting type's quorum, as `builtin:attendance` sets it. */
const meetingQuorum = v.object({ meeting: v.literal(true), presumed });

/** The category's own quorum: at least `min` members present and/or a fraction of all members. */
const ownQuorum = v.pipe(
	v.object({
		min: v.optional(count),
		fraction: v.optional(fraction),
		weighted,
		presumed,
	}),
	v.check(
		(value) => value.min !== undefined || value.fraction !== undefined,
		"quorum",
	),
);

export const quorumSchema = v.union([meetingQuorum, ownQuorum]);

export type CategoryQuorum = v.InferOutput<typeof quorumSchema>;

export const TIES = ["declined", "chair"] as const;

/** A rule: conditions that must all hold, an optional quorum, and what a tie means. */
const ruleSchema = v.object({
	conditions: v.pipe(v.array(conditionSchema), v.minLength(1), v.maxLength(5)),
	quorum: v.optional(quorumSchema),
	tie: v.optional(v.picklist(TIES)),
});

export type Rule = v.InferOutput<typeof ruleSchema>;

/**
 * A rule as categories stored it before conditions: one share, an optional limit on abstentions and an
 * optional least number of members present. It reads as the same rule in the current shape.
 */
const legacyRule = v.pipe(
	v.object({
		basis: v.picklist(BASES),
		threshold: fraction,
		abstentions: v.picklist(ABSTENTIONS),
		maxAbstention: v.optional(
			v.pipe(
				v.object({ ...fractionEntries, of: v.optional(v.picklist(BASES)) }),
				v.check((value) => value.num <= value.den, "fraction"),
			),
		),
		quorum: v.optional(v.object({ min: count })),
	}),
	v.transform(legacyToRule),
);

type LegacyRule = {
	basis: Basis;
	threshold: v.InferOutput<typeof fraction>;
	abstentions: (typeof ABSTENTIONS)[number];
	maxAbstention?:
		(v.InferOutput<typeof fraction> & { of?: Basis | undefined }) | undefined;
	quorum?: { min: number } | undefined;
};

/** The current shape of a legacy rule; it judges every tally as the legacy rule did. */
export function legacyToRule(legacy: LegacyRule): Rule {
	const conditions: Condition[] = [
		{
			kind: "share",
			basis: legacy.basis,
			threshold: legacy.threshold,
			abstentions: legacy.abstentions,
		},
	];
	if (legacy.maxAbstention !== undefined) {
		const { of, ...max } = legacy.maxAbstention;
		conditions.push({ kind: "abstentions", max, of: of ?? "cast" });
	}
	return {
		conditions,
		...(legacy.quorum === undefined
			? {}
			: { quorum: { min: legacy.quorum.min } }),
	};
}

export const categorySchema = v.object({
	key: v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9-]{0,39}$/)),
	label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
	// A stored category of the earlier shape is read in the current one; the next save writes that.
	rule: v.union([ruleSchema, legacyRule]),
	autoApply: v.boolean(),
	allowMajorityPlaceholder: v.optional(v.boolean()),
});

export type Category = v.InferOutput<typeof categorySchema>;

/** The list the settings hold: at most one category per key. */
export const categoriesSchema = v.pipe(
	v.array(categorySchema),
	v.maxLength(50),
	v.check(
		(list) => new Set(list.map((entry) => entry.key)).size === list.length,
		"duplicate",
	),
);

/** Which head counts a rule reads: the members present, and the number of all members. */
export function populationsOf(rule: Rule): {
	present: boolean;
	members: boolean;
} {
	const bases = rule.conditions.flatMap((condition) =>
		condition.kind === "share"
			? [condition.basis]
			: condition.kind === "abstentions"
				? [condition.of]
				: [],
	);
	const quorum = rule.quorum;
	return {
		present: bases.includes("present") || quorum !== undefined,
		members:
			bases.includes("members") ||
			(quorum !== undefined &&
				"fraction" in quorum &&
				quorum.fraction !== undefined),
	};
}

/** Whether any condition or the quorum counts vote weights. */
export function isWeighted(rule: Rule): boolean {
	return (
		rule.conditions.some((condition) => condition.weighted === true) ||
		(rule.quorum !== undefined &&
			"weighted" in rule.quorum &&
			rule.quorum.weighted === true)
	);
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
