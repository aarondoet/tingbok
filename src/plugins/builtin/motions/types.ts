/*
 * The public types of `builtin:motions`: the events other plugins observe
 * (`ctx.hooks.after("builtin:motions/motion.decided", …)`), delivered at least once, and the server exports
 * they read through `ctx.plugins.get("builtin:motions")`.
 */
import type { MotionLintData } from "@tingbok/plugin-sdk";
import type { MotionStatus, Votes } from "./block.ts";

/** A motion's decision as its public occurrences add it up; internal occurrences never count. */
export type MotionDecision =
	| { status?: undefined }
	| {
			status: MotionStatus;
			/** The protocol of the occurrence that wrote the status. */
			protocolId: string;
			/** That protocol's date, `YYYY-MM-DD`. */
			date: string;
	  };

/** A motion of a protocol's current public text, as a plugin that puts it to the vote reads it. */
export interface MotionInText {
	motionId: string;
	/** The text of the motion in this protocol, as plain text; empty when it only repeats an earlier motion. */
	body: string;
	/** The status this protocol writes itself; one from an earlier protocol does not count. */
	status?: MotionStatus;
	/** This protocol records votes for the motion. */
	voted: boolean;
	/** The category of the motion counts vote weights. */
	weighted: boolean;
}

/** A vote taken elsewhere, to be written into the block of its motion. */
export interface RecordedVote {
	protocolId: string;
	motionId: string;
	/** Counts (`for/against/abstain`), or the names per option as `proposers` are written: handles or names. */
	votes: Votes;
	/** The counts by weight; without them the block keeps none. */
	weightedVotes?: string;
	/** When the vote took place (`HH:mm`); without it the block keeps no time. */
	time?: string;
}

/**
 * The server-side exports of `builtin:motions`. They answer for whoever the plugin's code acts for: what that
 * user may not read looks as if it did not exist.
 */
export interface MotionsExports {
	/**
	 * The decision of a motion (`M-<n>`) in published public text, or `undefined` when no motion of
	 * this ID stands in a protocol they may read.
	 */
	decisionOf(motionId: string): Promise<MotionDecision | undefined>;
	/**
	 * The motions a meeting type raised on or after `from` (`YYYY-MM-DD`), oldest first, at most 200: their IDs
	 * and the dates of their first occurrences, no text. Empty for a type whose internal parts they may not read.
	 */
	motionsOfType(input: {
		typeId: string;
		from: string;
	}): Promise<{ motionId: string; createdOn: string }[]>;
	/** The motions of a protocol's current public text that have a number, in the order of the text. */
	motionsIn(protocolId: string): Promise<MotionInText[]>;
	/**
	 * Writes a vote into the block of its motion, in place of the votes, the weighted votes, the time and the
	 * casting vote that stand there. A user needs the permission to edit the protocol. The status stays: the category proposes it as for any vote. `found` is false
	 * when the protocol has no such block. A published protocol is refused, as for every write.
	 */
	recordVote(vote: RecordedVote): Promise<{ found: boolean }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:motions": MotionsExports;
	}
	interface PluginLintData {
		"builtin:motions": MotionLintData;
	}
	interface PluginEvents {
		"builtin:motions/motion.decided": {
			motionId: string;
			status: MotionStatus;
		};
		"builtin:motions/motion.deleted": { motionId: string };
		"builtin:motions/motion.changed": { motionIds: string[] };
	}
}
