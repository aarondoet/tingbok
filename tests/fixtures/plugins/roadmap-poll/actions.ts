import * as v from "valibot";

const date = v.pipe(v.string(), v.isoDate());

/** The ballot as this user votes in it, passed on to `VoteBox` as it is. */
const ballot = v.object({
	ballotId: v.string(),
	mode: v.picklist(["named", "secret"]),
	options: v.optional(v.array(v.object({ id: v.string(), label: v.string() }))),
	personId: v.string(),
	heads: v.number(),
	status: v.picklist(["open", "done"]),
	publicKey: v.optional(v.string()),
});

export const poll = v.object({
	pollId: v.string(),
	question: v.string(),
	/** Absent for somebody who has no vote, and after the end. */
	ballot: v.optional(ballot),
	/** The protocol of the chosen date, after the end. */
	path: v.optional(v.string()),
});

export const declared = {
	/** The meeting types the user may create protocols of. */
	targets: {
		input: v.object({}),
		output: v.array(v.object({ id: v.string(), name: v.string() })),
	},
	list: { input: v.object({}), output: v.array(poll) },
	open: {
		input: v.object({
			typeId: v.string(),
			question: v.pipe(v.string(), v.nonEmpty()),
			dates: v.pipe(v.array(date), v.minLength(2)),
		}),
		output: v.object({ pollId: v.string() }),
	},
	vote: {
		input: v.object({ pollId: v.string(), option: v.string() }),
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
	/** Ends the poll and creates the protocol of the date with the most votes. */
	close: { input: v.object({ pollId: v.string() }), output: v.object({}) },
};
