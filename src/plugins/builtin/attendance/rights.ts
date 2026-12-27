/*
 * Who votes and what a vote reaches, once other plugins have had their say (`voter.eligible`): the kind of the
 * people registry decides, unless a plugin gives or takes the right to vote, for a meeting or for one motion.
 */
import type { I18nKey, ServerContext } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	type Count,
	countAt,
	type GroupWeight,
	type PersonKind,
	type PresentEntry,
	type Voter,
	type VoteRight,
	votersAt,
	withVoteRight,
} from "./model.ts";
import type { VoterEligibility } from "./types.ts";

/** A person whose right to vote matters: an attendee, somebody represented, or one of the expected members. */
interface Asked {
	personId: string;
	kind: PersonKind;
}

/** The meeting the right to vote is asked for. */
export interface Meeting {
	protocolId: string;
	typeId: string;
}

/** What is counted for one vote: its time and its motion, or the whole meeting. */
export interface Vote {
	time?: string | undefined;
	motionId?: string | undefined;
}

/** What a vote reaches: the voters and counts at its time, and all members with the right to vote. */
export interface Electorate {
	count: Count;
	voters: Voter[];
	/** Absent while the meeting type expects nobody with the right to vote. */
	all?: { members: number; weight: number };
	/** The people whose right a plugin decided. */
	decided: { personId: string; eligible: boolean }[];
}

/** The attendees and those they hold a proxy for. */
export const peopleOf = (entries: readonly PresentEntry[]): Asked[] =>
	entries.flatMap((entry) => [entry, ...(entry.proxyFor ?? [])]);

export function createRights(ctx: Pick<ServerContext, "hooks">) {
	const point = ctx.hooks.defineHook(
		"voter.eligible",
		v.object({
			protocolId: v.string(),
			typeId: v.string(),
			personId: v.string(),
			kind: v.picklist(["member", "guest", "contact"]),
			motionId: v.optional(v.string()),
		}),
	);

	/** The answers of the plugins, by person; whoever none of them decides on is left out. */
	const answersFor = async (
		meeting: Meeting | undefined,
		asked: readonly Asked[],
		motionId?: string,
	): Promise<ReadonlyMap<string, VoterEligibility>> => {
		const answers = new Map<string, VoterEligibility>();
		if (meeting === undefined) return answers;
		const kinds = new Map(asked.map(({ personId, kind }) => [personId, kind]));
		await Promise.all(
			[...kinds].map(async ([personId, kind]) => {
				const answer = (await ctx.hooks.run(
					point as never,
					{
						...meeting,
						personId,
						kind,
						...(motionId === undefined ? {} : { motionId }),
					} as never,
				)) as unknown as VoterEligibility | undefined;
				if (answer !== undefined) answers.set(personId, answer);
			}),
		);
		return answers;
	};

	return {
		/** The entries with the kind that each person's right to vote gives them. */
		async voting(
			meeting: Meeting | undefined,
			entries: readonly PresentEntry[],
		): Promise<PresentEntry[]> {
			const answers = await answersFor(meeting, peopleOf(entries));
			return withVoteRight(entries, (id) => answers.get(id)?.eligible);
		},

		/** What each of the votes reaches; every person is asked about once per motion. */
		async electorates(
			meeting: Meeting | undefined,
			given: {
				entries: readonly PresentEntry[];
				expected: readonly Asked[];
				weight: GroupWeight;
			},
			votes: readonly Vote[],
		): Promise<Electorate[]> {
			const { entries, expected, weight } = given;
			const asked = [...peopleOf(entries), ...expected];
			const byMotion = new Map(
				await Promise.all(
					[...new Set(votes.map((vote) => vote.motionId))].map(
						async (motionId) =>
							[motionId, await answersFor(meeting, asked, motionId)] as const,
					),
				),
			);
			return votes.map(({ time, motionId }) => {
				const answers = byMotion.get(motionId)!;
				const rightOf: VoteRight = (id) => answers.get(id)?.eligible;
				const present = withVoteRight(entries, rightOf);
				const members = expected.filter(
					({ personId, kind }) => rightOf(personId) ?? kind === "member",
				);
				return {
					count: countAt(present, weight, time),
					voters: votersAt(present, weight, time),
					...(members.length === 0
						? {}
						: {
								all: {
									members: members.length,
									weight: members.reduce(
										(sum, { personId }) => sum + weight(personId),
										0,
									),
								},
							}),
					decided: [...answers].map(([personId, { eligible }]) => ({
						personId,
						eligible,
					})),
				};
			});
		},

		/**
		 * The people to whom the plugins' answers matter in this meeting: members who may not vote, and others who
		 * may, with the reason.
		 */
		async exceptions(
			meeting: Meeting,
			asked: readonly Asked[],
		): Promise<Map<string, { eligible: boolean; reason?: I18nKey }>> {
			const answers = await answersFor(meeting, asked);
			return new Map(
				asked.flatMap(({ personId, kind }) => {
					const answer = answers.get(personId);
					return answer === undefined || answer.eligible === (kind === "member")
						? []
						: [[personId, answer] as const];
				}),
			);
		},
	};
}
