/*
 * What this plugin uses of `tingbok:ballots`. A plugin that is installed separately comes without types for others, so
 * whoever builds on it writes down the part they need, from its guide.
 */
import type { Component } from "svelte";

export interface Option {
	id: string;
	label: string;
}

/** An open ballot as one of its voters sees it; only passed on to `VoteBox`. */
export interface VoterBallot {
	ballotId: string;
	mode: "named" | "secret";
	options?: readonly Option[];
	personId: string;
	heads: number;
	status: "open" | "done";
	publicKey?: string;
}

export type VoteOutcome =
	"counted" | "already" | "closed" | "not-a-voter" | "invalid";

export interface Ballots {
	open(input: {
		ref: string;
		question: string;
		options: readonly Option[];
		mode: "named";
		voters: readonly {
			personId: string;
			heads: number;
			weight: number;
			represented: readonly string[];
		}[];
	}): Promise<{ ballotId: string } | undefined>;
	get(ballotId: string): Promise<
		| {
				state: "open" | "closed" | "cancelled";
				result?: { counts: Readonly<Record<string, number>> };
		  }
		| undefined
	>;
	forVoter(input: {
		ballotId: string;
		personId: string;
	}): Promise<VoterBallot | undefined>;
	vote(input: {
		ballotId: string;
		personId: string;
		option: string;
	}): Promise<VoteOutcome>;
	close(ballotId: string): Promise<string>;
}

export interface BallotsClient {
	VoteBox: Component<{
		ballot: VoterBallot;
		subject: string;
		vote?: (option: string) => Promise<{ outcome: VoteOutcome }>;
		onvoted?: () => Promise<void> | void;
	}>;
}
