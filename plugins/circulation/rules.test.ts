import type {
	JudgedVote,
	VoteJudgement,
} from "@tingbok/plugin-sdk/builtin/motions";
import { describe, expect, it, vi } from "vitest";
import { decide } from "./rules.ts";
import type { Counts } from "./types.ts";

const rule = { conditions: [] } as never;
const nine = { heads: 9, weight: 12 };
const counts = (yes: number, against = 0, abstain = 0): Counts => ({
	for: yes,
	against,
	abstain,
});
const accepts = () => ({ status: "accepted" }) as const;
const terms = { participation: 0, unanimous: false, rule };

describe("the result of a vote", () => {
	it("is what the vote category makes of the votes that were given", () => {
		const judge = vi.fn<(vote: JudgedVote) => VoteJudgement>(accepts);
		expect(
			decide({ counts: counts(4, 1), voters: nine }, terms, judge),
		).toEqual({ state: "accepted" });
		expect(judge).toHaveBeenLastCalledWith({
			rule,
			votes: counts(4, 1),
			present: { heads: 5, weight: 5 },
			members: nine,
		});
		judge.mockReturnValue({ status: "declined" });
		expect(
			decide(
				{ counts: counts(1, 1), weights: counts(5, 2), voters: nine },
				terms,
				judge,
			),
		).toEqual({ state: "declined" });
		expect(judge).toHaveBeenLastCalledWith(
			expect.objectContaining({
				weights: counts(5, 2),
				present: { heads: 2, weight: 7 },
			}),
		);
	});

	it.each([
		// 50 % of nine voters are five of them.
		[50, 4, "invalid"],
		[50, 5, "accepted"],
		[100, 8, "invalid"],
		[100, 9, "accepted"],
		// Nobody voted at all.
		[0, 0, "invalid"],
		[0, 1, "accepted"],
	])("with %i %% participation and %i votes is %s", (percent, votes, state) => {
		expect(
			decide(
				{ counts: counts(votes), voters: nine },
				{ ...terms, participation: percent },
				accepts,
			),
		).toEqual(
			state === "invalid"
				? { state, reason: "participation" }
				: { state: "accepted" },
		);
	});

	it("needs a yes from everybody who voted when it has to be unanimous", () => {
		const unanimous = { ...terms, unanimous: true };
		const of = (votes: Counts) =>
			decide({ counts: votes, voters: nine }, unanimous, accepts).state;
		expect(of(counts(5))).toBe("accepted");
		expect(of(counts(5, 1))).toBe("declined");
		expect(of(counts(5, 0, 1))).toBe("declined");
	});

	it("is not valid when the vote category gives none", () => {
		expect(
			decide({ counts: counts(1), voters: nine }, terms, () => ({
				status: undefined,
				reason: "quorum",
			})),
		).toEqual({ state: "invalid", reason: "quorum" });
	});
});
