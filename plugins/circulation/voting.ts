/*
 * The life of a resolution from its start to its end: who takes part, its vote in the voting engine, and what the votes
 * come to. Every step may run twice and on several instances at once: each works under the lock of the resolution's row
 * and does nothing when another one was there first.
 */
import type {
	EventHandle,
	PluginDb,
	PluginExports,
	ServerContext,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import { decide } from "./rules.ts";
import {
	participant,
	type Participant,
	resolution,
	type Resolution,
	type StoredResult,
} from "./schema.ts";
import type { Terms } from "./terms.ts";
import { newToken, tokenHashOf } from "./tokens.ts";
import {
	type Counts,
	type Ended,
	numberOf,
	type ResolutionEvent,
} from "./types.ts";

export type Engine = PluginExports["tingbok:ballots"];
export type Context = Pick<ServerContext, "db" | "plugins" | "secrets">;

/** A resolution whose vote was started: what is empty in a draft is there. */
export type Started = Resolution & {
	terms: Terms;
	timeZone: string;
	startedBy: string;
};

export const isStarted = (row: Resolution): row is Started =>
	row.terms !== null;

export const eventOf = (row: Resolution): ResolutionEvent => ({
	resolutionId: row.id,
	number: numberOf(row.number),
	typeId: row.typeId,
});

/** The engine names the options of a vote for and against like a motion does. */
const countsOf = (votes: Record<string, number>): Counts => ({
	for: votes["for"]!,
	against: votes["against"]!,
	abstain: votes["abstain"]!,
});

/** The people who take part in a resolution. */
export const participantsOf = (
	db: PluginDb,
	resolutionId: string,
): Promise<Participant[]> =>
	db
		.select()
		.from(participant)
		.where(eq(participant.resolutionId, resolutionId))
		.orderBy(participant.currentId, participant.personId);

/** Whose personal link a token is of, and for which resolution. */
export async function participantOfToken(
	db: PluginDb,
	token: string,
): Promise<{ row: Participant; found: Resolution } | undefined> {
	const [match] = await db
		.select({ row: participant, found: resolution })
		.from(participant)
		.innerJoin(resolution, eq(resolution.id, participant.resolutionId))
		.where(eq(participant.tokenHash, tokenHashOf(token)));
	return match;
}

/** The resolution, locked until the transaction ends. */
export async function lock(
	tx: PluginDb,
	id: string,
): Promise<Resolution | undefined> {
	const [row] = await tx
		.select()
		.from(resolution)
		.where(eq(resolution.id, id))
		.for("update");
	return row;
}

export interface Voting {
	/** Turns a draft into a vote. The vote itself opens with `launch`. */
	begin(
		tx: PluginDb,
		draft: Resolution,
		input: {
			terms: Terms;
			timeZone: string;
			startedBy: string;
			voters: readonly {
				personId: string;
				weight: number;
				/** Somebody who gets a personal link. */
				link: boolean;
			}[];
		},
	): Promise<void>;
	/** Opens the vote of a resolution that was started, once. Answers the ballot, also when it was open already. */
	launch(tx: PluginDb, id: string): Promise<string | undefined>;
	/** Ends a resolution whose ballot is closed, once. */
	finish(tx: PluginDb, id: string): Promise<void>;
	/** Closes the vote when nobody is left to vote and nobody may change a vote. */
	closeWhenComplete(row: Resolution): Promise<void>;
	/** Takes a resolution back. False when it is over already. */
	withdraw(tx: PluginDb, id: string): Promise<boolean>;
}

export function createVoting(
	ctx: Context,
	deps: {
		now: () => Temporal.Instant;
		started: EventHandle<ResolutionEvent>;
		closed: EventHandle<ResolutionEvent & { state: Ended }>;
		deadlineOf(row: Started): Temporal.Instant;
	},
): Voting {
	const engine = (): Engine => ctx.plugins.get("tingbok:ballots")!;
	const motions = () => ctx.plugins.get("builtin:motions")!;

	const end = async (
		tx: PluginDb,
		row: Resolution,
		state: Ended,
		result?: StoredResult,
	) => {
		await tx
			.update(resolution)
			.set({
				state,
				closedAt: deps.now().toString({ smallestUnit: "millisecond" }),
				...(result === undefined ? {} : { result }),
			})
			.where(eq(resolution.id, row.id));
		await deps.closed.emit(tx, { ...eventOf(row), state });
	};

	return {
		async begin(tx, draft, { voters, ...start }) {
			await tx
				.update(resolution)
				.set({ state: "open", ...start })
				.where(eq(resolution.id, draft.id));
			for (const { personId, weight, link } of voters) {
				const id = crypto.randomUUID();
				await tx.insert(participant).values({
					id,
					resolutionId: draft.id,
					personId,
					currentId: personId,
					weight,
					...(link ? newToken(ctx.secrets, id) : {}),
				});
			}
			await deps.started.emit(tx, eventOf(draft));
		},

		async launch(tx, id) {
			const row = await lock(tx, id);
			if (row?.state !== "open" || !isStarted(row)) return undefined;
			if (row.ballotId !== null) return row.ballotId;
			const voters = await participantsOf(tx, id);
			// The ballot of an attempt that was interrupted before it was noted here.
			const opened =
				(await engine().find(id))[0] ??
				(await engine().open({
					ref: id,
					question: `${numberOf(row.number)} ${row.title}`,
					mode: row.terms.mode,
					...(row.terms.changeable ? { changeable: true } : {}),
					voters: voters.map(({ personId, weight }) => ({
						personId,
						heads: 1,
						weight,
						represented: [],
					})),
					closesAt: deps.deadlineOf(row),
				}))!;
			await tx
				.update(resolution)
				.set({ ballotId: opened.ballotId })
				.where(eq(resolution.id, id));
			return opened.ballotId;
		},

		async finish(tx, id) {
			const row = await lock(tx, id);
			if (row?.state !== "open" || !isStarted(row) || row.ballotId === null) {
				return;
			}
			const ballot = await engine().get(row.ballotId);
			if (ballot?.state !== "closed") return;
			const { counts, weights } = ballot.result!;
			// Terms count weights only in votes by name, and the engine knows the weights of those.
			const tallied = {
				counts: countsOf(counts),
				...(row.terms.weighted ? { weights: countsOf(weights!) } : {}),
				voters: { heads: ballot.heads, weight: ballot.weight },
			};
			const decision = decide(tallied, row.terms, (vote) =>
				motions().judgeVote(vote),
			);
			await end(tx, row, decision.state, {
				...tallied,
				...("reason" in decision ? { reason: decision.reason } : {}),
			});
		},

		async closeWhenComplete(row) {
			if (row.ballotId === null || row.terms?.changeable !== false) return;
			const ballot = await engine().get(row.ballotId);
			if (ballot?.state === "open" && ballot.voted >= ballot.heads) {
				await engine().close(row.ballotId);
			}
		},

		async withdraw(tx, id) {
			const row = await lock(tx, id);
			if (row?.state !== "open") return false;
			if (row.ballotId !== null) await engine().cancel(row.ballotId);
			await end(tx, row, "withdrawn");
			return true;
		},
	};
}
