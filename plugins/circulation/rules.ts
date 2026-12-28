/* What the votes of a resolution come to under its terms. Pure: the plugin of the motions judges the vote category. */
import type {
	JudgedVote,
	VoteJudgement,
} from "@tingbok/plugin-sdk/builtin/motions";
import type { Terms } from "./terms.ts";
import type { Counts, Invalid } from "./types.ts";

/** A closed vote: the counts, and everybody who could vote. */
export interface Tallied {
	counts: Counts;
	/** Missing where nobody counted the weights, as in a secret vote. */
	weights?: Counts;
	voters: { heads: number; weight: number };
}

export type Decision =
	{ state: "accepted" | "declined" } | { state: "invalid"; reason: Invalid };

const totalOf = (counts: Counts) =>
	counts.for + counts.against + counts.abstain;

/**
 * Only the votes that were given count: they are the "members present" of the vote category, and everybody who may
 * vote is "all members".
 */
export function decide(
	{ counts, weights, voters }: Tallied,
	terms: Pick<Terms, "participation" | "unanimous" | "rule">,
	judge: (vote: JudgedVote) => VoteJudgement,
): Decision {
	const heads = totalOf(counts);
	if (heads === 0 || heads * 100 < terms.participation * voters.heads) {
		return { state: "invalid", reason: "participation" };
	}
	if (terms.unanimous && counts.for < heads) return { state: "declined" };
	const { status } = judge({
		rule: terms.rule,
		votes: counts,
		...(weights === undefined ? {} : { weights }),
		present: {
			heads,
			weight: weights === undefined ? heads : totalOf(weights),
		},
		members: voters,
	});
	return status === undefined
		? { state: "invalid", reason: "quorum" }
		: { state: status };
}
