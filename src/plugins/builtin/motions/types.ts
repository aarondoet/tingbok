/*
 * The public types of `builtin:motions`: the events other plugins observe
 * (`ctx.hooks.after("builtin:motions/motion.decided", …)`), delivered at least once, and the server exports
 * they read through `ctx.plugins.get("builtin:motions")`.
 */
import type { HookSpec, I18nKey, MotionLintData } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type { Component } from "svelte";
import type { MotionDto } from "./actions.ts";
import type { Casting, MotionStatus, Votes } from "./block.ts";
import type { Rule } from "./category.ts";
import type { Outcome, Tally } from "./outcome.ts";

export type { MotionDto, MotionStatus, Tally, Votes };

/** The rule of a vote category: what a vote needs to be accepted. Keep it as it is and give it to `judgeVote`. */
export type VoteRule = Rule;

/** What the rule makes of a vote: accepted or declined, or no result with the reason. */
export type VoteJudgement =
	| Pick<Extract<Outcome, { yes: number }>, "status" | "belowQuorum">
	| Extract<Outcome, { status: undefined }>;

/** A vote category as the administrators defined it. */
export interface VoteCategory {
	key: string;
	label: string;
	rule: VoteRule;
	/** It counts vote weights, so a vote needs `weights`. */
	weighted: boolean;
}

/** Exact counts of a vote. */
export interface VoteCounts {
	for: number;
	against: number;
	abstain: number;
}

/** A vote that was taken elsewhere, for `judgeVote`. */
export interface JudgedVote {
	rule: VoteRule;
	votes: VoteCounts;
	/** The votes by weight; only where they are known. */
	weights?: VoteCounts;
	/** Who counts as "members present", by heads and by weight. */
	present: { heads: number; weight: number };
	/** Who counts as "all members". */
	members: { heads: number; weight: number };
}

/** A motion's decision as its public occurrences add it up; internal occurrences never count. */
export type MotionDecision =
	| { status?: undefined }
	| {
			status: MotionStatus;
			/** The protocol of the occurrence that wrote the status, or that records a decision made outside. */
			protocolId: string;
			/** That protocol's date, `YYYY-MM-DD`; for a decision made outside, its own. */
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

/** A motion as another plugin reads it: what the protocols its caller may read add up to. */
export interface MotionInfo {
	/** `M-<n>`. */
	id: string;
	/** The meeting type that raised it. */
	typeId: string;
	/** Absent while it is undecided. */
	status?: MotionStatus;
	/** Why it was decided so, when the protocol says it. */
	rationale?: string;
	/** The votes as written: counts (`for/against/abstain`), or names per option. */
	votes?: Votes;
	/** The key of the category that applies. */
	category?: string;
	/** Handles or names, as written. */
	proposers: string[];
	tags: string[];
	/** The text, without its formatting. */
	body: string;
	/** True until the protocol that raised it, or that records it, is published. */
	draft: boolean;
	/** The day of the meeting that raised it, or of the decision outside of one. */
	createdOn: string;
	/** It was decided outside of a protocol (`createOutside`). */
	outside: boolean;
	/** The protocols it stands in or is referred to in, earliest first. */
	protocolIds: string[];
}

/** Which motions `list` returns. An absent key does not filter. */
export interface MotionQuery {
	ids?: readonly string[];
	status?: readonly (MotionStatus | "undecided")[];
	/** Keys of categories. */
	category?: readonly string[];
	/** Handles or names, as written. */
	proposer?: readonly string[];
	tag?: readonly string[];
	/** Ids of the meeting types that raised them. */
	typeIds?: readonly string[];
	/** Only the motions that stand in this protocol or are referred to there. */
	protocolId?: string;
}

/** A vote that a rule of another plugin may decide. */
export interface MotionVote {
	protocolId: string;
	typeId: string;
	/** Absent before the protocol was compiled with the motion in it. */
	motionId?: string;
	/** The key of the category that applies. */
	category?: string;
	votes: Votes;
	/** The counts by heads, guests left out, when they can be counted. */
	tally?: Tally;
	/** The counts by vote weight, when they are known. */
	weightedTally?: Tally;
	/** `HH:mm`. */
	time?: string;
	casting?: Casting;
	/** What the category's own rule proposes. */
	proposed?: MotionStatus;
}

/** What a rule makes of a vote: a status, or none with the reason why there is none yet. */
export interface MotionOutcome {
	status?: MotionStatus;
	/** One line, at most 500 characters. With a status it is written into the protocol, as the
	 * motion's `rationale`. */
	reason?: string;
}

/** What a handler of `motion.before-decide` returns to refuse. */
export interface DecisionDenial {
	reason: I18nKey;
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

/** A motion that was decided without a meeting, for example by circulation. */
export interface OutsideMotion {
	/** What your plugin calls it (at most 200 characters): the same key again gives the same motion. */
	key: string;
	/** The meeting type that decided. */
	typeId: string;
	/** The wall-clock time of the decision. */
	decidedAt: Temporal.PlainDateTime;
	status: MotionStatus;
	/** The text, as plain text. */
	body: string;
	/** Counts (`for/against/abstain`), or the names per option as `proposers` are written. */
	votes?: Votes;
	rationale?: string;
	/** The key of a category. Without one the motion has none; the type's default is for votes in meetings. */
	category?: string;
	/** Handles or names. */
	proposers?: readonly string[];
	tags?: readonly string[];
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
	/** Nothing without `builtin:motions.read`. */
	get(motionId: string): Promise<MotionInfo | undefined>;
	/** The newest first. Nothing without `builtin:motions.read`. */
	list(query?: MotionQuery): Promise<MotionInfo[]>;
	/**
	 * Decides a motion in the text of a protocol, or with `open` takes its status back there. A user needs the
	 * permission to edit the protocol. `rationale` replaces the one that stands there. `found` is false when the
	 * protocol has no such block. Refused with an `ActionAbort` when another plugin objects.
	 */
	setStatus(decision: {
		protocolId: string;
		motionId: string;
		status: MotionStatus | "open";
		rationale?: string;
	}): Promise<{ found: boolean }>;
	/** The vote categories, in the order of the settings. Everybody may know them. */
	categories(): Promise<VoteCategory[]>;
	/**
	 * What a category's rule makes of a vote that was taken elsewhere, such as by circulation. Nobody has a casting vote
	 * there, so a tie is declined where the chair would decide it, and the quorum of the meeting type does not apply.
	 */
	judgeVote(vote: JudgedVote): VoteJudgement;
	/**
	 * Creates a decided motion that stands in no protocol, once per `key`. Until `recordOutside` names a
	 * protocol and that one is published, only those see it who may read the internal parts of the meeting type.
	 * Only for the system: check first what your caller may decide.
	 */
	createOutside(motion: OutsideMotion): Promise<{ motionId: string }>;
	/**
	 * Names the protocol whose text records a motion made by `createOutside`: when it is published, whoever may
	 * read it sees the motion. `null` takes the record back. `found` is false for a motion that your plugin did
	 * not create. Only for the system.
	 */
	recordOutside(record: {
		motionId: string;
		protocolId: string | null;
	}): Promise<{ found: boolean }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:motions": MotionsExports;
	}
	interface PluginClientExports {
		"builtin:motions": {
			/** One motion by its number, as whoever is signed in may see it. */
			MotionCard: Component<{ id: string }>;
			/** The counts of a vote with a bar of their shares. */
			VoteBar: Component<{ votes: Votes; tally?: Tally }>;
		};
	}
	interface PluginSlots {
		/** At the end of a motion's card in the editor's preview. */
		"builtin:motions/motion.card": {
			protocolId: string;
			/** Absent before the motion has a number. */
			motionId?: string;
		};
		/** On a motion's own page, before the protocols it appears in. */
		"builtin:motions/motion.page": { motionId: string };
	}
	interface PluginComponents {
		/** A motion where it is only read: on its page and where another plugin shows it. */
		"builtin:motions/MotionCard": { motion: MotionDto; people: boolean };
		"builtin:motions/VoteBar": { votes: Votes; tally?: Tally };
	}
	interface PluginHookPoints {
		/**
		 * The outcome of a vote by a rule of your own, in place of the category's. The first handler that returns
		 * something decides; `undefined` leaves the vote to the others. It is asked whenever a motion with votes is
		 * shown to an editor or decided, so answer quickly and without side effects.
		 */
		"builtin:motions/motion.outcome": HookSpec<
			MotionVote,
			"resolve",
			MotionOutcome
		>;
		/**
		 * Before a motion is accepted or declined. A reason refuses it. `by` says how: `automatic` for a category
		 * that applies its outcome itself, `user` for the buttons of the app, `plugin` for `setStatus`, and `text`
		 * for a status that stands in the text; that one is asked at each check of the text, and a refusal blocks
		 * publishing.
		 */
		"builtin:motions/motion.before-decide": HookSpec<
			{
				protocolId: string;
				typeId: string;
				motionId?: string;
				status: MotionStatus;
				by: "automatic" | "user" | "plugin" | "text";
				userId?: string;
			},
			"collect",
			DecisionDenial
		>;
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
