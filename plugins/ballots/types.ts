/*
 * The public types of `tingbok:ballots`: the engine other plugins run their own votes on
 * (`ctx.plugins.get("tingbok:ballots")`), and the events of a ballot.
 */
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type {
	CastOutcome,
	CloseOutcome,
	IssueOutcome,
	VoteOutcome,
} from "./engine.ts";
import type { Counts, Mode, Option } from "./model.ts";

/** What is voted on: a motion in a protocol, or something of another plugin, named by a reference of its own. */
export type Subject =
	| { kind: "motion"; protocolId: string; motionId: string }
	| { kind: "other"; ref: string };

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
	/** The heads and the weight of everyone who may vote. */
	heads: number;
	weight: number;
	/** The heads that have voted. */
	voted: number;
	/** What the browser blinds the papers of a secret ballot for, while it is open. */
	publicKey?: string;
	/** Only of a closed ballot. The counts by weight are missing where nobody counted them. */
	result?: { counts: Counts; weightedVotes?: string };
}

/**
 * The server-side exports of `tingbok:ballots`. They need the system level (`ctx.asSystem`): the caller decides who may do
 * what first, since the engine only knows the voters it was given. The votes on the papers of a secret ballot arrive at the plugin's own public route.
 */
export interface BallotsExports {
	/** Opens a ballot on a subject of the calling plugin; undefined while that subject has an open one. */
	open(input: {
		ref: string;
		question: string;
		mode: "named" | "secret";
		voters: readonly Voter[];
		/** When the ballot closes by itself. Without it somebody has to close it. */
		closesAt?: Temporal.Instant;
	}): Promise<{ ballotId: string } | undefined>;
	get(ballotId: string): Promise<BallotSummary | undefined>;
	/** A voter's own vote in a named ballot; it is final. */
	vote(input: {
		ballotId: string;
		personId: string;
		option: Option;
	}): Promise<VoteOutcome>;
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
		option: Option;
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
	ref?: string | undefined;
}
