/* The actions of the plugin: what the client sends and gets. */
import * as v from "valibot";
import { COUNT_MAX, MODES, OPTIONS } from "./model.ts";
import { SIGNATURE_LENGTH, TOKEN_LENGTH } from "./paper-format.ts";

const id = v.pipe(v.string(), v.maxLength(100));
const ballotId = v.pipe(v.string(), v.uuid());
const option = v.picklist(OPTIONS);
const count = v.pipe(
	v.number(),
	v.integer(),
	v.minValue(0),
	v.maxValue(COUNT_MAX),
);
const counts = v.object({ for: count, against: count, abstain: count });
/** The counts by weight, as a motion writes them. */
const weightedVotes = v.pipe(
	v.string(),
	v.regex(/^\d{1,6}\/\d{1,6}\/\d{1,6}$/),
);

/** Text in base64url that stands for a fixed number of bytes. */
const encoded = (length: number) =>
	v.pipe(v.string(), v.length(length), v.regex(/^[\w-]+$/));

/** The most papers one voter collects: their own and one for each person they represent. */
export const PAPERS_MAX = 500;

/** Why a ballot was not opened. */
export const OPEN_PROBLEMS = [
	/** The protocol is published, or being published. */
	"locked",
	/** The motion is not in the text any more, or has no number. */
	"gone",
	/** The protocol already says what became of the motion. */
	"decided",
	/** The attendance lists nobody who may vote. */
	"no-voters",
	/** More voters than a motion can list by name. */
	"too-many-voters",
	/** Two voters would be written with the same name. */
	"same-name",
	/** The category counts vote weights, which would give away who voted. */
	"weighted",
	/** One voter stands for more people than papers are handed out for. */
	"too-many-proxies",
	"already-open",
] as const;
export type OpenProblem = (typeof OPEN_PROBLEMS)[number];

const voterView = v.object({
	personId: v.string(),
	name: v.string(),
	heads: v.number(),
	weight: v.number(),
	/** Signs in with an account, so the person can vote on a device. */
	hasAccount: v.boolean(),
});

const ballotView = v.object({
	id: v.string(),
	motionId: v.string(),
	question: v.string(),
	mode: v.picklist(MODES),
	state: v.picklist(["open", "closed"]),
	voteTime: v.optional(v.string()),
	weighted: v.boolean(),
	heads: v.number(),
	/** The heads that have voted. */
	voted: v.number(),
	/** Only of a closed ballot. */
	result: v.optional(
		v.object({ counts, weightedVotes: v.optional(v.string()) }),
	),
	/** Whether the result of a closed ballot is in the protocol. */
	written: v.optional(v.picklist(["pending", "written", "failed"])),
	/** What the reader may do as a voter in an open ballot on people's own devices. */
	mine: v.optional(
		v.object({
			personId: v.string(),
			heads: v.number(),
			/** `done`: voted, or collected the papers of a secret ballot. */
			status: v.picklist(["open", "done"]),
			/** The key the papers of a secret ballot are blinded for. */
			publicKey: v.optional(v.string()),
		}),
	),
	/** For whoever runs the vote, while it is open. */
	voters: v.optional(
		v.array(
			v.object({
				...voterView.entries,
				/** `entered`: by the minute taker; `papers`: collected the papers of a secret ballot. */
				status: v.picklist(["missing", "voted", "entered", "papers"]),
				/** Only of a vote that the minute taker entered. */
				option: v.optional(option),
			}),
		),
	),
});
export type BallotView = v.InferOutput<typeof ballotView>;

const inBallot = { protocol: id, ballot: ballotId };
const done = v.object({ outcome: v.picklist(["done", "gone"]) });
const voteOutcome = v.object({
	outcome: v.picklist([
		"counted",
		"already",
		"closed",
		"not-a-voter",
		"invalid",
	]),
});

export const declared = {
	/** The ballots of a protocol as the reader sees them. Every write answers for itself; this is asked again. */
	overview: {
		input: v.object({ protocol: id }),
		output: v.object({
			slug: v.optional(v.string()),
			/** The protocol still takes changes, so ballots may open and close: the client asks again. */
			live: v.boolean(),
			canEdit: v.boolean(),
			/** The reader sees all ballots of the protocol; otherwise only those they vote in. */
			readsAll: v.boolean(),
			/** The reader's own person, if they have one. */
			personId: v.optional(v.string()),
			ballots: v.array(ballotView),
		}),
	},
	/** What the form that opens a ballot offers. */
	prepare: {
		input: v.object({ protocol: id }),
		output: v.object({
			locked: v.boolean(),
			motions: v.array(
				v.object({
					motionId: v.string(),
					body: v.string(),
					decided: v.boolean(),
					voted: v.boolean(),
					weighted: v.boolean(),
					/** Who may vote on this motion, where that differs from `voters`: a plugin excluded somebody. */
					voters: v.optional(v.array(voterView)),
				}),
			),
			/** Who may vote in the meeting. */
			voters: v.array(voterView),
		}),
	},
	open: {
		input: v.object({ protocol: id, motion: id, mode: v.picklist(MODES) }),
		output: v.object({ problem: v.optional(v.picklist(OPEN_PROBLEMS)) }),
	},
	vote: { input: v.object({ ...inBallot, option }), output: voteOutcome },
	enter: {
		input: v.object({ ...inBallot, person: id, option: v.nullable(option) }),
		output: voteOutcome,
	},
	papers: {
		input: v.object({
			...inBallot,
			blinded: v.pipe(
				v.array(encoded(SIGNATURE_LENGTH)),
				v.minLength(1),
				v.maxLength(PAPERS_MAX),
			),
		}),
		output: v.variant("outcome", [
			v.object({
				outcome: v.literal("issued"),
				signatures: v.array(v.string()),
			}),
			v.object({
				outcome: v.picklist(["already", "closed", "not-a-voter", "invalid"]),
			}),
		]),
	},
	close: {
		input: v.object({
			...inBallot,
			/** The votes counted in the room: all of them, or those on paper beside a secret ballot. */
			counts: v.optional(counts),
			weightedVotes: v.optional(weightedVotes),
		}),
		output: v.object({ outcome: v.picklist(["closed", "gone", "too-many"]) }),
	},
	cancel: { input: v.object(inBallot), output: done },
	/** Writes the result of a closed ballot into the protocol again. */
	write: {
		input: v.object(inBallot),
		output: v.object({ written: v.boolean() }),
	},
};

export type Overview = v.InferOutput<typeof declared.overview.output>;
export type Prepared = v.InferOutput<typeof declared.prepare.output>;

/** A vote on a paper of a secret ballot, as the public route takes it. */
export const castInput = v.object({
	ballot: ballotId,
	token: encoded(TOKEN_LENGTH),
	signature: encoded(SIGNATURE_LENGTH),
	/** An option of the ballot: another plugin may have given it options of its own. */
	option: v.pipe(v.string(), v.maxLength(64)),
});
export const castOutput = v.object({
	outcome: v.picklist(["counted", "already", "closed", "invalid"]),
});

// The build generates this for an installed plugin; the plugin is type-checked without being installed.
declare module "@tingbok/plugin-sdk" {
	interface PluginActions {
		"tingbok:ballots": typeof declared;
	}
}
