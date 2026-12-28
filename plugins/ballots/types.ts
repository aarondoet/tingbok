/*
 * The public types of `tingbok:ballots`: the engine other plugins run their own votes on
 * (`ctx.plugins.get("tingbok:ballots")`), and the events of a ballot.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type { Component } from "svelte";
import type {
	CastOutcome,
	CloseOutcome,
	IssueOutcome,
	VoteOutcome,
} from "./engine.ts";
import type { BallotOption, Mode, Votes } from "./model.ts";

export type { BallotOption, Votes } from "./model.ts";

/** What is voted on: a motion in a protocol, or something of another plugin, named by a reference of its own. */
export type Subject =
	| { kind: "motion"; protocolId: string; motionId: string }
	| { kind: "other"; plugin: PluginId; ref: string };

/** Somebody who may vote, with the heads and the weight of the vote: their own and those of the represented. */
export interface Voter {
	personId: string;
	heads: number;
	weight: number;
	represented: readonly string[];
}

/** A ballot as another plugin sees it: no names, and no interim result while it is open. */
export interface BallotSummary {
	ballotId: string;
	state: "open" | "closed" | "cancelled";
	mode: Mode;
	/** Voters may replace their vote until the ballot closes. */
	changeable?: boolean;
	/** The options the ballot was opened with; absent for `for`, `against` and `abstain`. */
	options?: readonly BallotOption[];
	/** The heads and the weight of everyone who may vote. */
	heads: number;
	weight: number;
	/** The heads that have voted. */
	voted: number;
	/** What the browser blinds the papers of a secret ballot for, while it is open. */
	publicKey?: string;
	/**
	 * Only of a closed ballot: the votes for each option, by heads and by weight. The weights are missing where nobody
	 * counted them, as in every secret ballot.
	 */
	result?: { counts: Votes; weights?: Votes };
}

/**
 * An open ballot as one of its voters sees it: what `VoteBox` shows. `choice` is for that person alone; the rest holds
 * nothing that others may not see.
 */
export interface VoterBallot {
	ballotId: string;
	mode: "named" | "secret";
	/** The options to choose from; absent for `for`, `against` and `abstain`. */
	options?: readonly BallotOption[];
	personId: string;
	/** For how many heads the person votes. */
	heads: number;
	/** `done`: voted, or collected the papers of a secret ballot. */
	status: "open" | "done";
	/** The person may replace their vote until the ballot closes. */
	changeable?: boolean;
	/** The id of the option the person chose so far; only where the vote can be changed. */
	choice?: string;
	/** What the browser blinds the papers of a secret ballot for. */
	publicKey?: string;
}

/** What `VoteBox` needs from the plugin that shows it. */
export interface VoteBoxProps {
	/** The ballot from `forVoter`. */
	ballot: VoterBallot;
	/** What is voted on, in a few words: for the question before a vote, and for screen readers. */
	subject: string;
	/** Sends the vote of a named ballot to an action of yours, which passes it to `vote`. */
	vote?: (option: string) => Promise<{ outcome: VoteOutcome }>;
	/**
	 * Sends the blinded papers of a secret ballot to an action of yours, which passes them to `issue`. The votes
	 * themselves do not go through your plugin.
	 */
	collect?: (blinded: string[]) => Promise<IssueOutcome>;
	/** Runs after each vote. */
	onvoted?: () => Promise<void> | void;
}

/**
 * The server-side exports of `tingbok:ballots`. They need the system level (`ctx.asSystem`): the caller decides who may do
 * what first, since the engine only knows the voters it was given. The votes on the papers of a secret ballot arrive at the plugin's own public route.
 */
export interface BallotsExports {
	/**
	 * Opens a ballot on a subject of the calling plugin; undefined while that subject has an open one. Each voter
	 * chooses one of the options for each of their heads. What the votes mean is up to the calling plugin.
	 */
	open(input: {
		/** A name of your own for the subject. Other plugins may use the same one for theirs. */
		ref: string;
		question: string;
		/** 2 to 100 options, in their order. Without them people vote for, against or abstain. */
		options?: readonly BallotOption[];
		mode: "named" | "secret";
		/** Voters may replace their vote until the ballot closes. Only with `named`; it throws with `secret`. */
		changeable?: boolean;
		voters: readonly Voter[];
		/** When the ballot closes by itself. Without it somebody has to close it. */
		closesAt?: Temporal.Instant;
	}): Promise<{ ballotId: string } | undefined>;
	get(ballotId: string): Promise<BallotSummary | undefined>;
	/** All ballots of the calling plugin on this subject, the newest first. */
	find(ref: string): Promise<BallotSummary[]>;
	/** An open ballot for one of its voters, for `VoteBox`; undefined for anybody else, and once it ended. */
	forVoter(input: {
		ballotId: string;
		personId: string;
	}): Promise<VoterBallot | undefined>;
	/** A voter's own vote in a named ballot. It is final, unless the ballot was opened as `changeable`. */
	vote(input: {
		ballotId: string;
		personId: string;
		/** `for`, `against` or `abstain`, or the id of one of the ballot's options. */
		option: string;
	}): Promise<VoteOutcome>;
	/**
	 * Who chose what in a closed ballot by name, without those who did not vote; undefined for any other ballot. It is up
	 * to your plugin who may see it.
	 */
	votesOf(
		ballotId: string,
	): Promise<{ personId: string; option: string }[] | undefined>;
	/** Signs the blinded papers of a voter in a secret ballot, one for each head. */
	issue(input: {
		ballotId: string;
		personId: string;
		blinded: readonly string[];
	}): Promise<IssueOutcome>;
	/** Counts the vote on a paper of a secret ballot. */
	cast(input: {
		ballotId: string;
		token: string;
		signature: string;
		option: string;
	}): Promise<CastOutcome>;
	/** Closes a ballot and adds its votes up; `gone` when it is not open. */
	close(ballotId: string): Promise<CloseOutcome["outcome"]>;
	/** Ends a ballot without a result and deletes its votes. False when it is not open. */
	cancel(ballotId: string): Promise<boolean>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"tingbok:ballots": BallotsExports;
	}
	interface PluginClientExports {
		"tingbok:ballots": {
			/**
			 * Where a voter votes on their own device. In a secret ballot it makes, blinds and uses the papers itself, so that
			 * no other plugin sees which vote came from which device. Needs JavaScript.
			 */
			VoteBox: Component<VoteBoxProps>;
			/** Removes what this browser still holds of a secret ballot. Call it when the ballot is over. */
			forgetPapers(ballotId: string): void;
		};
	}
	interface PluginLiveTopics {
		/**
		 * A ballot of the protocol opened, got a vote, closed or was cancelled, or its result was written; for whoever
		 * reads the internal version. A secret ballot is silent while it is open.
		 */
		"tingbok:ballots/protocol": { protocolId: string };
		/** A ballot that this person votes in opened, closed or was cancelled; for the person's own account. */
		"tingbok:ballots/voter": { personId: string };
	}
	interface PluginEvents {
		"tingbok:ballots/ballot.opened": BallotEvent;
		"tingbok:ballots/ballot.closed": BallotEvent;
		"tingbok:ballots/ballot.cancelled": BallotEvent;
	}
}

/** Which ballot, and what it was about: a motion of a protocol, or the reference of another plugin. */
export interface BallotEvent {
	ballotId: string;
	protocolId?: string | undefined;
	motionId?: string | undefined;
	/** The plugin that opened the ballot, and its own name for the subject. */
	plugin?: PluginId | undefined;
	ref?: string | undefined;
}
