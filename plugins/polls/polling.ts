/*
 * The life of a poll from its start to its end. Every step may run twice and on several instances at once: each works
 * under the lock of the poll's row and does nothing when another one was there first.
 */
import type {
	EventHandle,
	PluginDb,
	PluginExports,
	ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { asc, eq } from "drizzle-orm";
import { participant, type Participant, poll, type Poll } from "./schema.ts";
import { instantOf } from "./times.ts";
import { tokenHashOf } from "./tokens.ts";
import type { State } from "./types.ts";

export type Engine = PluginExports["tingbok:ballots"];

export const stateOf = ({ endedAt, chosen }: Poll): State =>
	endedAt === null ? "open" : chosen === null ? "ended" : "decided";

/** Nobody can answer any more, also when the job that ends the poll has not run yet. */
export const isOver = (
	{ endedAt, deadline, timeZone }: Poll,
	now: Temporal.Instant,
): boolean =>
	endedAt !== null ||
	(deadline !== null &&
		Temporal.Instant.compare(instantOf(deadline, timeZone), now) <= 0);

/** Everybody who takes part in a poll, in a fixed order. */
export const participantsOf = (
	db: PluginDb,
	pollId: string,
): Promise<Participant[]> =>
	db
		.select()
		.from(participant)
		.where(eq(participant.pollId, pollId))
		.orderBy(asc(participant.id));

export async function pollById(
	db: PluginDb,
	id: string,
): Promise<Poll | undefined> {
	const [row] = await db.select().from(poll).where(eq(poll.id, id));
	return row;
}

/** What a link opens: the poll, and whose personal link it is; nobody's for the shared one. */
export async function ofToken(
	db: PluginDb,
	token: string,
): Promise<{ row: Poll; own?: Participant } | undefined> {
	const hash = tokenHashOf(token);
	const [personal] = await db
		.select({ row: poll, own: participant })
		.from(participant)
		.innerJoin(poll, eq(poll.id, participant.pollId))
		.where(eq(participant.tokenHash, hash));
	if (personal !== undefined) return personal;
	const [row] = await db.select().from(poll).where(eq(poll.tokenHash, hash));
	return row && { row };
}

/** The poll, locked until the transaction ends. `share` lets others answer at the same time. */
export async function lock(
	tx: PluginDb,
	id: string,
	strength: "share" | "update" = "update",
): Promise<Poll | undefined> {
	const [row] = await tx
		.select()
		.from(poll)
		.where(eq(poll.id, id))
		.for(strength);
	return row;
}

export interface Polling {
	/** Opens the vote of an anonymous poll, once. */
	launch(tx: PluginDb, id: string): Promise<void>;
	/** Ends a poll, once. Answers whether it was open. */
	end(
		tx: PluginDb,
		id: string,
		options: { byDeadline: boolean },
	): Promise<boolean>;
	/** Deletes a poll with every answer. */
	remove(tx: PluginDb, row: Poll): Promise<void>;
}

export function createPolling(
	ctx: Pick<ServerContext, "plugins">,
	deps: {
		now: () => Temporal.Instant;
		ended: EventHandle<{ pollId: string; byDeadline: boolean }>;
	},
): Polling {
	const engine = (): Engine => ctx.plugins.get("tingbok:ballots")!;

	const openBallot = async (tx: PluginDb, row: Poll): Promise<string> => {
		if (row.ballotId !== null) return row.ballotId;
		const voters = await participantsOf(tx, row.id);
		const { ballotId } =
			// The ballot of an attempt that was interrupted before it was noted here.
			(await engine().find(row.id))[0] ??
			(await engine().open({
				ref: row.id,
				question: row.title,
				options: row.options.map(({ id, label }) => ({ id, label: label! })),
				mode: "secret",
				voters: voters.map(({ id }) => ({
					personId: id,
					heads: 1,
					weight: 1,
					represented: [],
				})),
				...(row.deadline === null
					? {}
					: { closesAt: instantOf(row.deadline, row.timeZone) }),
			}))!;
		await tx.update(poll).set({ ballotId }).where(eq(poll.id, row.id));
		return ballotId;
	};

	return {
		async launch(tx, id) {
			const row = await lock(tx, id);
			if (row?.anonymous && row.endedAt === null) await openBallot(tx, row);
		},

		async end(tx, id, { byDeadline }) {
			const row = await lock(tx, id);
			if (row === undefined || row.endedAt !== null) return false;
			let counts: Poll["counts"] = null;
			if (row.anonymous) {
				const ballotId = await openBallot(tx, row);
				await engine().close(ballotId);
				counts = (await engine().get(ballotId))!.result!.counts;
			}
			await tx
				.update(poll)
				.set({
					endedAt: deps.now().toString({ smallestUnit: "millisecond" }),
					counts,
				})
				.where(eq(poll.id, id));
			await deps.ended.emit(tx, { pollId: id, byDeadline });
			return true;
		},

		async remove(tx, { id, ballotId, endedAt }) {
			if (ballotId !== null && endedAt === null) {
				await engine().cancel(ballotId);
			}
			await tx.delete(poll).where(eq(poll.id, id));
		},
	};
}
