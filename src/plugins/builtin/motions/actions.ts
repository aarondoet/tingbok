/*
 * The actions of `builtin:motions` as the client sees them: their inputs, outputs and the DTOs.
 */
import * as v from "valibot";
import {
	CASTING,
	COMPACT_VOTES,
	MOTION_ID,
	rationaleSchema,
	STATUSES,
	VOTE_TIME,
	votesSchema,
} from "./block.ts";
import { categoriesSchema } from "./category.ts";

export const status = v.picklist(STATUSES);
const motionId = v.pipe(v.string(), v.regex(MOTION_ID));
const text = v.pipe(v.string(), v.maxLength(200));

const personView = v.object({
	personId: v.string(),
	name: v.string(),
	kind: v.picklist(["member", "guest", "contact"]),
	archived: v.boolean(),
	forgotten: v.boolean(),
});

const proposerView = v.object({
	/** As the document writes it. */
	written: v.string(),
	person: v.optional(personView),
});

export type ProposerDto = v.InferOutput<typeof proposerView>;

const categoryView = v.object({
	key: v.string(),
	label: v.optional(v.string()),
	isDefault: v.boolean(),
});

/** A motion as one reader sees it. */
const motionView = v.object({
	id: v.string(),
	typeId: v.string(),
	typeName: v.string(),
	status: v.optional(status),
	rationale: v.optional(v.string()),
	votes: v.optional(votesSchema),
	category: v.optional(categoryView),
	proposers: v.array(proposerView),
	tags: v.array(v.string()),
	body: v.string(),
	draft: v.boolean(),
	/** It was decided outside of a protocol. */
	outside: v.boolean(),
	createdOn: v.string(),
	/** In how many protocols the reader sees it. */
	appearances: v.number(),
});

export type MotionDto = v.InferOutput<typeof motionView>;

const place = v.object({
	protocolId: v.string(),
	slug: v.string(),
	title: v.string(),
	typeName: v.string(),
	date: v.string(),
	draft: v.boolean(),
	kind: v.picklist(["occurrence", "reference"]),
	internal: v.boolean(),
	agendaTitle: v.optional(v.string()),
	agendaAnchor: v.optional(v.string()),
	/** The motion at that point, for an occurrence. */
	status: v.optional(status),
	votes: v.optional(votesSchema),
	/** A decision sheet was stored when this protocol was published. */
	sheet: v.boolean(),
});

export type PlaceDto = v.InferOutput<typeof place>;

/** The decision of a motion outside of a protocol, with the protocol that records it. */
const outsideView = v.object({
	date: v.string(),
	protocol: v.optional(
		v.object({ slug: v.string(), title: v.string(), date: v.string() }),
	),
});

export type OutsideDto = v.InferOutput<typeof outsideView>;

const proposed = v.union([
	v.object({
		status,
		yes: v.number(),
		weightedYes: v.optional(v.number()),
		/** The quorum is not met and the category presumes it: decided, with a warning. */
		belowQuorum: v.optional(v.literal(true)),
	}),
	v.object({
		status: v.undefined(),
		reason: v.picklist([
			"no-attendance",
			"no-members",
			"quorum",
			"placeholder",
			"weighted-votes",
			"casting",
			"placeholder-not-allowed",
			"unknown-category",
		]),
	}),
	/** By a rule of another plugin; without a status there is no outcome yet. */
	v.object({
		custom: v.literal(true),
		status: v.optional(status),
		note: v.optional(v.string()),
	}),
]);

const tallyView = v.object({
	for: v.union([v.number(), v.literal("M")]),
	against: v.number(),
	abstain: v.number(),
});

const card = v.object({
	/** Whether proposers resolve to people. */
	people: v.boolean(),
	printable: v.boolean(),
	/** The protocol is publishing or published: nothing can be written. */
	locked: v.boolean(),
	status: v.optional(status),
	/** Why it was decided so. */
	rationale: v.optional(v.string()),
	votes: v.optional(votesSchema),
	category: v.optional(categoryView),
	proposers: v.array(proposerView),
	/** The counts, guests left out; proxy holders count for those they represent. */
	tally: v.optional(tallyView),
	/** The counts by vote weight, when they are known. */
	weightedTally: v.optional(tallyView),
	/** The vote's own time, weighted votes and casting vote, as the card's record form edits them. */
	time: v.optional(v.string()),
	weightedVotes: v.optional(v.string()),
	casting: v.optional(v.picklist(CASTING)),
	/** The category counts vote weights, so the record form offers weighted votes. */
	weighted: v.optional(v.boolean()),
	/** The category lets the chair's casting vote decide a tie. */
	castingVote: v.optional(v.boolean()),
	outcome: v.optional(proposed),
	/** The type and the category both allow the majority placeholder `M`. */
	majorityPlaceholder: v.boolean(),
	/** The people group proposers are limited to. */
	proposerGroup: v.optional(v.string()),
});

export type CardDto = v.InferOutput<typeof card>;

/** What a motion shows where a protocol is read. */
export type MotionViewData = Pick<
	CardDto,
	"status" | "rationale" | "votes" | "category" | "proposers" | "weightedVotes"
> & {
	/** The motion's number, once it has one. */
	id?: string;
	/** Whether the reader may open the motion's page. */
	linked?: boolean;
};

export const declared = {
	card: {
		input: v.object({
			protocolId: v.string(),
			attributes: v.record(v.string(), v.unknown()),
		}),
		output: card,
	},
	record: {
		input: v.object({
			protocolId: v.string(),
			id: motionId,
			votes: v.optional(v.pipe(v.string(), v.regex(COMPACT_VOTES))),
			/** `null` removes the weighted votes. */
			weightedVotes: v.optional(
				v.nullable(v.pipe(v.string(), v.regex(COMPACT_VOTES))),
			),
			/**
			 * The time of the vote; `null` removes it. Votes recorded without one on the meeting's day get the
			 * current time.
			 */
			time: v.optional(v.nullable(v.pipe(v.string(), v.regex(VOTE_TIME)))),
			/** `null` removes the casting vote. */
			casting: v.optional(v.nullable(v.picklist(CASTING))),
			/** `open` removes the status. */
			status: v.optional(v.picklist([...STATUSES, "open"])),
			/** Why it was decided so; `null` removes it. Another status without a rationale removes it as well. */
			rationale: v.optional(v.nullable(rationaleSchema)),
			/** `person:<id>` as the picker gives it, or a name as written. */
			proposers: v.optional(v.pipe(v.array(text), v.maxLength(200))),
		}),
		output: v.object({ changed: v.boolean() }),
	},
	apply: {
		input: v.object({ protocolId: v.string(), id: motionId }),
		output: v.object({ changed: v.boolean() }),
	},
	print: {
		input: v.object({ protocolId: v.string(), id: motionId }),
		output: v.object({ queued: v.boolean() }),
	},
	printable: {
		input: v.object({}),
		output: v.object({ printable: v.boolean() }),
	},
	list: {
		input: v.object({
			status: v.optional(v.picklist([...STATUSES, "undecided"])),
			category: v.optional(text),
			proposer: v.optional(text),
			typeId: v.optional(text),
		}),
		output: v.object({
			people: v.boolean(),
			categories: v.array(v.object({ key: v.string(), label: v.string() })),
			/** The meeting types of the visible motions with their undecided counts. */
			types: v.array(
				v.object({ id: v.string(), name: v.string(), undecided: v.number() }),
			),
			motions: v.array(motionView),
		}),
	},
	get: {
		input: v.object({ id: motionId }),
		output: v.object({
			people: v.boolean(),
			motion: v.optional(motionView),
			places: v.array(place),
			/** For a motion that was decided outside of a protocol. */
			outside: v.optional(outsideView),
		}),
	},
	categories: {
		input: v.object({}),
		output: v.object({ categories: categoriesSchema }),
	},
	saveCategories: {
		input: v.object({ categories: categoriesSchema }),
		output: v.object({
			/** The categories that could not be removed, with the types whose default they are. */
			inUse: v.array(v.object({ key: v.string(), types: v.array(v.string()) })),
		}),
	},
	typeSettings: {
		input: v.object({ typeId: v.string() }),
		output: v.object({
			people: v.boolean(),
			categories: v.array(
				v.object({
					key: v.string(),
					label: v.string(),
					majorityPlaceholder: v.boolean(),
				}),
			),
			defaultCategory: v.optional(v.string()),
			allowMajorityPlaceholder: v.boolean(),
			proposerGroup: v.optional(v.object({ groupId: v.string() })),
		}),
	},
	saveTypeSettings: {
		input: v.object({
			typeId: v.string(),
			defaultCategory: text,
			allowMajorityPlaceholder: v.boolean(),
			proposerGroup: text,
		}),
		output: v.object({ unknownCategory: v.boolean() }),
	},
};
