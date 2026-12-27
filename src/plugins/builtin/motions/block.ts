/*
 * The `motion` block of `builtin:motions` (alias `decision`): the fields of a motion. Pure.
 */
import * as v from "valibot";

/** The block type's name and its alias, as a fence writes them. */
export const MOTION_LANG = "motion";
export const DECISION_ALIAS = "decision";

/** A motion's identity as the compile assigns it: `M-<n>`. */
export const MOTION_ID = /^M-\d+$/;

/** The decided statuses; a motion without one is undecided (open). */
export const STATUSES = ["accepted", "declined"] as const;

export type MotionStatus = (typeof STATUSES)[number];

/** The majority placeholder: the required majority was reached, the exact yes count was not recorded. */
export const PLACEHOLDER = "M";

/**
 * Compact votes, `for/against/abstain`. `M` is read in every position, so that the lint can say where it is
 * not allowed; only the first one can be valid.
 */
export const COMPACT_VOTES = /^(M|\d{1,6})\/(M|\d{1,6})\/(M|\d{1,6})$/;

/** The three options of a vote, in the order of the compact form. */
export const OPTIONS = ["for", "against", "abstain"] as const;

export type VoteOption = (typeof OPTIONS)[number];

const name = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200));

const handleKey = (text: string) => text.replace(/^@/, "").toLowerCase();

const unique = (list: string[]) =>
	new Set(list.map(handleKey)).size === list.length;

/** A list of names, each once. */
const names = v.pipe(
	v.array(name),
	v.maxLength(200),
	v.check(unique, "duplicate"),
);

/** The names per option; `M` as an option's value is read so that the lint can refuse it. */
const namedVotes = v.strictObject({
	for: v.optional(v.union([names, v.literal(PLACEHOLDER)])),
	against: v.optional(v.union([names, v.literal(PLACEHOLDER)])),
	abstain: v.optional(v.union([names, v.literal(PLACEHOLDER)])),
});

export const votesSchema = v.union([
	v.pipe(v.string(), v.regex(COMPACT_VOTES)),
	namedVotes,
]);

export type Votes = v.InferOutput<typeof votesSchema>;

/** The most characters a rationale has. */
export const RATIONALE_MAX = 500;

export const rationaleSchema = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(RATIONALE_MAX),
);

/** The time of a vote on the protocol's date, `HH:mm`. */
export const VOTE_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** The chair's casting vote on a tie. */
export const CASTING = ["for", "against"] as const;

export type Casting = (typeof CASTING)[number];

/** The fields of a motion. All are optional: a later occurrence inherits what it leaves out. */
export const motionBlock = v.object({
	id: v.optional(
		v.pipe(v.string(), v.regex(MOTION_ID), v.metadata({ undocumented: true })),
	),
	status: v.optional(v.picklist(STATUSES)),
	/** Why it was decided so, in one line, such as the rule that applied. It belongs to the status beside it. */
	rationale: v.optional(rationaleSchema),
	votes: v.optional(votesSchema),
	/** The votes by weight, `for/against/abstain`, for a category with weighted conditions. */
	weightedVotes: v.optional(v.pipe(v.string(), v.regex(COMPACT_VOTES))),
	/** When the vote took place: quorum and bases count the attendance at that time. */
	time: v.optional(v.pipe(v.string(), v.regex(VOTE_TIME))),
	/** The chair's casting vote, which decides a tie in a category that allows one. */
	casting: v.optional(v.picklist(CASTING)),
	category: v.optional(
		v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)),
	),
	/** Who filed the motion: handles or display names, in the written order. */
	proposers: v.optional(names),
	tags: v.optional(names),
	/** Reserved. */
	amends: v.optional(v.pipe(v.string(), v.metadata({ undocumented: true }))),
});

export type MotionBlockData = v.InferOutput<typeof motionBlock>;
