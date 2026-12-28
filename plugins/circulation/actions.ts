/* The actions of the plugin: what its pages send and get. */
import * as v from "valibot";
import { kindEntries } from "./terms.ts";
import { WALL_TIME } from "./times.ts";
import {
	COMMENT_MAX,
	MODES,
	NUMBER,
	STATES,
	TEXT_MAX,
	TITLE_MAX,
} from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const number = v.pipe(v.string(), v.regex(NUMBER));
const token = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));
const choice = v.object({ id: v.string(), name: v.string() });
const counts = v.object({
	for: v.number(),
	against: v.number(),
	abstain: v.number(),
});
const names = v.object({
	for: v.array(v.string()),
	against: v.array(v.string()),
	abstain: v.array(v.string()),
});

/** Why a kind was not saved. */
export const KIND_PROBLEMS = [
	"gone",
	"too-many",
	"group",
	"category",
	"weighted-secret",
	"record-type",
] as const;

/** Why a draft was not saved, or the vote on it not started. */
export const DRAFT_PROBLEMS = [
	"gone",
	"title",
	"kind",
	"deadline",
	"approves",
	"no-voters",
	"category",
	"weighted-secret",
] as const;

/** Whose vote it is: somebody signed in names the resolution, somebody with a personal link its token. */
const voterEntries = {
	id: v.optional(number),
	token: v.optional(token),
};

/** A resolution as one reader sees it. */
export const resolutionView = v.object({
	id: v.string(),
	typeId: v.string(),
	typeName: v.string(),
	/** The kind of a draft can be gone. */
	kind: v.optional(v.string()),
	title: v.string(),
	body: v.string(),
	state: v.picklist(STATES),
	deadline: v.string(),
	timeZone: v.string(),
	files: v.array(
		v.object({ id: v.string(), name: v.string(), size: v.number() }),
	),
	/** The protocol whose minutes it approves, for whoever may read that one. */
	approves: v.optional(v.object({ name: v.string(), slug: v.string() })),
	/** What the vote needs to be accepted. */
	terms: v.optional(
		v.object({
			mode: v.picklist(MODES),
			changeable: v.boolean(),
			names: v.boolean(),
			unanimous: v.boolean(),
			participation: v.number(),
			category: v.string(),
		}),
	),
	/** While the vote runs: how many of how many have voted. */
	turnout: v.optional(v.object({ voted: v.number(), voters: v.number() })),
	/** The reader's own vote, for the box of the voting plugin: a `VoterBallot`. */
	ballot: v.optional(v.unknown()),
	/** Only for somebody who takes part. */
	comment: v.optional(v.string()),
	result: v.optional(
		v.object({
			closedAt: v.string(),
			counts: v.optional(counts),
			weights: v.optional(counts),
			voters: v.optional(v.number()),
			byLink: v.number(),
			reason: v.optional(v.picklist(["participation", "quorum"])),
			motionId: v.optional(v.string()),
		}),
	),
	/** Who chose what, for the readers of the internal parts. */
	voters: v.optional(names),
	/** Whose votes came through a personal link, for the same readers. */
	linkVoters: v.optional(v.array(v.string())),
	comments: v.array(v.object({ name: v.string(), text: v.string() })),
	/** The reader may change, start or delete the draft. */
	mayEdit: v.boolean(),
	/** The reader may close the vote or withdraw the resolution. */
	mayEnd: v.boolean(),
});
export type ResolutionView = v.InferOutput<typeof resolutionView>;

const inType = { typeId: id, id: number };
const done = v.object({ done: v.boolean() });

export const declared = {
	/** The resolutions the reader takes part in or may read, and the meeting types to start one in. */
	list: {
		input: v.object({}),
		output: v.object({
			resolutions: v.array(
				v.object({
					id: v.string(),
					title: v.string(),
					typeName: v.string(),
					state: v.picklist(STATES),
					deadline: v.string(),
					/** The reader can vote and has not voted. */
					waiting: v.boolean(),
				}),
			),
			/** There are older ones that the list leaves out. */
			more: v.boolean(),
			types: v.array(choice),
		}),
	},
	resolution: {
		input: v.object({ id: v.optional(v.string()) }),
		output: v.object({ resolution: v.optional(resolutionView) }),
	},
	/** The same for somebody with a personal link. */
	linked: {
		input: v.object({ token: v.optional(token) }),
		output: v.object({ resolution: v.optional(resolutionView) }),
	},

	// -- Voting ----------------------------------------------------------------------------------------------
	vote: {
		input: v.object({
			...voterEntries,
			option: v.picklist(["for", "against", "abstain"]),
		}),
		output: v.object({
			outcome: v.picklist([
				"counted",
				"already",
				"closed",
				"not-a-voter",
				"invalid",
			]),
		}),
	},
	/** Signs the papers of a secret vote. The votes on them go to the voting plugin. */
	papers: {
		input: v.object({
			...voterEntries,
			blinded: v.pipe(
				v.array(v.pipe(v.string(), v.maxLength(2000))),
				v.maxLength(1),
			),
		}),
		output: v.unknown(),
	},
	/** After a vote: ends the resolution when nobody is left to vote. */
	settle: { input: v.object(voterEntries), output: v.object({}) },
	comment: {
		input: v.object({ ...voterEntries, text: text(COMMENT_MAX) }),
		output: done,
	},

	// -- Running a resolution ----------------------------------------------------------------------------------
	draft: {
		input: v.object({ typeId: id, id: v.optional(number) }),
		output: v.object({
			typeName: v.string(),
			kinds: v.array(
				v.object({
					id: v.string(),
					name: v.string(),
					/** The deadline to suggest. */
					deadline: v.string(),
				}),
			),
			timeZone: v.string(),
			/** The published protocols whose minutes are not approved yet. */
			approvable: v.array(choice),
			stored: v.optional(
				v.object({
					kindId: v.nullable(v.string()),
					title: v.string(),
					body: v.string(),
					deadline: v.string(),
					approves: v.nullable(v.string()),
				}),
			),
		}),
	},
	saveDraft: {
		input: v.object({
			typeId: id,
			/** Absent for a new one. */
			id: v.optional(number),
			kindId: id,
			title: text(TITLE_MAX),
			body: text(TEXT_MAX),
			deadline: v.pipe(v.string(), v.regex(WALL_TIME)),
			approves: v.optional(id),
		}),
		output: v.object({
			id: v.optional(v.string()),
			problem: v.optional(v.picklist(DRAFT_PROBLEMS)),
		}),
	},
	/** Who may vote on a draft, and who of them would not learn of it or could not vote. */
	electorate: {
		input: v.object(inType),
		output: v.object({ voters: v.number(), unreachable: v.array(v.string()) }),
	},
	start: {
		input: v.object(inType),
		output: v.object({ problem: v.optional(v.picklist(DRAFT_PROBLEMS)) }),
	},
	removeDraft: { input: v.object(inType), output: done },
	removeFile: { input: v.object({ ...inType, file: id }), output: done },
	close: { input: v.object(inType), output: done },
	withdraw: { input: v.object(inType), output: done },

	// -- The kinds of a meeting type ---------------------------------------------------------------------------
	kinds: {
		input: v.object({ typeId: id }),
		output: v.object({
			kinds: v.array(v.object({ id: v.string(), ...kindEntries })),
			groups: v.array(choice),
			categories: v.array(
				v.object({ id: v.string(), name: v.string(), weighted: v.boolean() }),
			),
			/** The meeting types whose protocols may record the resolutions. */
			types: v.array(choice),
		}),
	},
	saveKind: {
		input: v.object({ typeId: id, id: v.optional(id), ...kindEntries }),
		output: v.object({ problem: v.optional(v.picklist(KIND_PROBLEMS)) }),
	},
	removeKind: {
		input: v.object({ typeId: id, id }),
		output: done,
	},
};

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:circulation": typeof declared;
	}
}
