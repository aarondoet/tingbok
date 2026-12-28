/*
 * The engine of a ballot over the plugin's own tables: it opens, takes votes, closes and cancels. It knows nothing
 * of protocols or permissions: `server.ts` asks who may do what, and other plugins do so for their own subjects.
 *
 * Every function runs in the transaction it is given, and every change of a ballot takes the lock of its row first.
 * A vote therefore either counts or finds the ballot closed, and two instances never count one vote twice.
 */
import type { PluginDb, PluginId, Secrets } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, desc, eq, isNull, notExists } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
	type BallotOption,
	checkOptions,
	compactOf,
	type Counts,
	countsOfCompact,
	isNamed,
	type Mode,
	noVotesOn,
	type Option,
	OPTIONS,
	plus,
	sumOf,
	totalOf,
	type Votes,
} from "./model.ts";
import { ballot, namedVote, spentToken, voter } from "./schema.ts";
import { createKeys, digestOf, isSigned, signBlinded } from "./tokens.ts";
import type { Subject, Voter } from "./types.ts";

export type BallotRow = typeof ballot.$inferSelect;
export type VoterRow = typeof voter.$inferSelect;

/** The ids of the options of a ballot, in their order. */
const optionsOf = ({ options }: BallotRow): readonly string[] =>
	options?.map(({ id }) => id) ?? OPTIONS;

/** The database does not keep the order of the options. */
const inOrder = (row: BallotRow, votes: Votes): Votes =>
	plus(noVotesOn(optionsOf(row)), votes);

/** The votes of a ballot so far, by option. */
export const countsOf = (row: BallotRow): Votes =>
	row.optionCounts === null
		? { for: row.for, against: row.against, abstain: row.abstain }
		: inOrder(row, row.optionCounts);

/** The votes of a closed ballot by weight; undefined where nobody counted them. */
export const weightsOf = (row: BallotRow): Votes | undefined => {
	if (row.optionWeights !== null) return inOrder(row, row.optionWeights);
	return row.weightedVotes === null
		? undefined
		: countsOfCompact(row.weightedVotes);
};

/** The columns that hold these votes: a ballot has either its own options or the three of a motion. */
const countColumns = (row: BallotRow, votes: Votes) =>
	row.options === null ? votes : { optionCounts: votes };

/** What the private key of a ballot is sealed for. */
const keyScope = (ballotId: string) => `ballot:${ballotId}`;

export interface NewBallot {
	subject: Subject;
	question: string;
	/** The options of another plugin's ballot; `for`, `against` and `abstain` without them. */
	options?: readonly BallotOption[] | undefined;
	mode: Mode;
	/** A voter may replace their vote until the ballot closes. Refused in a secret ballot. */
	changeable?: boolean | undefined;
	voters: readonly Voter[];
	weighted?: boolean;
	voteTime?: string | undefined;
	closesAt?: Temporal.Instant | undefined;
	openedBy?: string | undefined;
	now: Temporal.Instant;
}

/** Opens a ballot; undefined when its subject has an open one. */
export async function openBallot(
	tx: PluginDb,
	secrets: Secrets,
	input: NewBallot,
): Promise<string | undefined> {
	if (input.options !== undefined) checkOptions(input.options);
	if (input.changeable === true && input.mode !== "named") {
		// Nobody can find the earlier vote of a person there.
		throw new Error("Only a vote by name can be changed");
	}
	const id = randomUUID();
	const keys = input.mode === "secret" ? await createKeys() : undefined;
	const total = (of: "heads" | "weight") =>
		input.voters.reduce((sum, entry) => sum + entry[of], 0);
	const opened = await tx
		.insert(ballot)
		.values({
			id,
			...(input.subject.kind === "motion"
				? {
						protocolId: input.subject.protocolId,
						motionId: input.subject.motionId,
					}
				: {
						subjectPlugin: input.subject.plugin,
						subjectRef: input.subject.ref,
					}),
			...(input.options === undefined
				? {}
				: {
						options: input.options.map(({ id: option, label }) => ({
							id: option,
							label,
						})),
						optionCounts: noVotesOn(input.options.map((entry) => entry.id)),
					}),
			question: input.question,
			mode: input.mode,
			changeable: input.changeable ?? false,
			weighted: input.weighted ?? false,
			voteTime: input.voteTime ?? null,
			openedAt: input.now,
			openedBy: input.openedBy ?? null,
			closesAt: input.closesAt ?? null,
			heads: total("heads"),
			weight: total("weight"),
			...(keys === undefined
				? {}
				: {
						publicKey: keys.publicKey,
						sealedKey: secrets.seal(keys.privateKey, keyScope(id)),
					}),
		})
		.onConflictDoNothing()
		.returning({ id: ballot.id });
	if (opened.length === 0) return undefined;
	if (input.voters.length > 0) {
		await tx.insert(voter).values(
			input.voters.map(({ personId, heads, weight, represented }) => ({
				ballotId: id,
				personId,
				heads,
				weight,
				represented: [...represented],
			})),
		);
	}
	return id;
}

/** The ballot while it is open. `share` lets others vote at the same time, and keeps it open until the end. */
async function lockOpen(
	tx: PluginDb,
	ballotId: string,
	strength: "share" | "no key update" | "update",
): Promise<BallotRow | undefined> {
	const [found] = await tx
		.select()
		.from(ballot)
		.where(eq(ballot.id, ballotId))
		.for(strength);
	return found?.state === "open" ? found : undefined;
}

const sameVoter = (ballotId: string, personId: string) =>
	and(eq(voter.ballotId, ballotId), eq(voter.personId, personId));

const sameVote = (ballotId: string, personId: string) =>
	and(eq(namedVote.ballotId, ballotId), eq(namedVote.personId, personId));

async function voterOf(tx: PluginDb, ballotId: string, personId: string) {
	const [found] = await tx
		.select()
		.from(voter)
		.where(sameVoter(ballotId, personId));
	return found;
}

/**
 * `counted` is the first vote, or one that replaces it where the ballot allows that; `already` is another one, which
 * changes nothing; `invalid` names no option of the ballot.
 */
export type VoteOutcome =
	"counted" | "already" | "closed" | "not-a-voter" | "invalid";

/** A voter's own vote in a named ballot. It is final, unless the ballot lets voters change it. */
export async function voteNamed(
	tx: PluginDb,
	{
		ballotId,
		personId,
		option,
	}: { ballotId: string; personId: string; option: string },
): Promise<VoteOutcome> {
	const found = await lockOpen(tx, ballotId, "share");
	if (found?.mode !== "named") return "closed";
	if (!optionsOf(found).includes(option)) return "invalid";
	if ((await voterOf(tx, ballotId, personId)) === undefined) {
		return "not-a-voter";
	}
	const own = tx
		.insert(namedVote)
		.values({ ballotId, personId, option, byEditor: false });
	const written = await (
		found.changeable
			? own.onConflictDoUpdate({
					target: [namedVote.ballotId, namedVote.personId],
					set: { option },
				})
			: own.onConflictDoNothing()
	).returning({ personId: namedVote.personId });
	return written.length === 0 ? "already" : "counted";
}

/**
 * The vote of a voter as the minute taker enters it, in a roll call or for somebody without a device; `null` takes
 * it back. A vote that the voter cast themselves stays.
 */
export async function enterVote(
	tx: PluginDb,
	{
		ballotId,
		personId,
		option,
	}: { ballotId: string; personId: string; option: Option | null },
): Promise<VoteOutcome> {
	const found = await lockOpen(tx, ballotId, "share");
	if (found === undefined || !isNamed(found.mode)) return "closed";
	if ((await voterOf(tx, ballotId, personId)) === undefined) {
		return "not-a-voter";
	}
	const entered = eq(namedVote.byEditor, true);
	if (option === null) {
		await tx
			.delete(namedVote)
			.where(and(sameVote(ballotId, personId), entered));
		return "counted";
	}
	const written = await tx
		.insert(namedVote)
		.values({ ballotId, personId, option, byEditor: true })
		.onConflictDoUpdate({
			target: [namedVote.ballotId, namedVote.personId],
			set: { option },
			setWhere: entered,
		})
		.returning({ personId: namedVote.personId });
	return written.length === 0 ? "already" : "counted";
}

export type IssueOutcome =
	| { outcome: "issued"; signatures: string[] }
	/** Somebody who is no voter, a closed ballot, papers that were collected already, or unusable values. */
	| { outcome: "not-a-voter" | "closed" | "already" | "invalid" };

/**
 * Signs the papers of a voter in a secret ballot: one for each head they vote for, once. The same request again
 * gets the same answer, so an answer that got lost can be asked for again.
 */
export async function issuePapers(
	tx: PluginDb,
	secrets: Secrets,
	{
		ballotId,
		personId,
		blinded,
	}: { ballotId: string; personId: string; blinded: readonly string[] },
): Promise<IssueOutcome> {
	const found = await lockOpen(tx, ballotId, "share");
	if (found?.mode !== "secret") return { outcome: "closed" };
	const person = await voterOf(tx, ballotId, personId);
	if (person === undefined) return { outcome: "not-a-voter" };
	if (blinded.length !== person.heads) return { outcome: "invalid" };
	const signatures = signBlinded(
		secrets.open(found.sealedKey!, keyScope(ballotId)),
		blinded,
	);
	if (signatures === undefined) return { outcome: "invalid" };
	const digest = digestOf(blinded);
	const first = await tx
		.update(voter)
		.set({ issued: digest })
		.where(and(sameVoter(ballotId, personId), isNull(voter.issued)))
		.returning({ personId: voter.personId });
	if (first.length === 0) {
		// Read again: another request may have collected the papers since the voter was read.
		const now = await voterOf(tx, ballotId, personId);
		if (now!.issued !== digest) return { outcome: "already" };
	}
	return { outcome: "issued", signatures };
}

/** `invalid`: the paper carries no signature of this ballot, or the vote names no option of it. */
export type CastOutcome = "counted" | "already" | "closed" | "invalid";

/** Counts the vote on a paper of a secret ballot. Nobody knows whose it is; each paper counts once. */
export async function castPaper(
	tx: PluginDb,
	{
		ballotId,
		token,
		signature,
		option,
	}: { ballotId: string; token: string; signature: string; option: string },
): Promise<CastOutcome> {
	// Checked before the ballot is locked: anybody can send something here, and only a real paper may hold others up.
	const [{ publicKey } = { publicKey: null }] = await tx
		.select({ publicKey: ballot.publicKey })
		.from(ballot)
		.where(eq(ballot.id, ballotId));
	if (publicKey === null) return "closed";
	if (!isSigned(publicKey, { token, signature })) return "invalid";
	const found = await lockOpen(tx, ballotId, "no key update");
	if (found === undefined) return "closed";
	// Before the paper is used up: with it, the vote can still be sent.
	if (!optionsOf(found).includes(option)) return "invalid";
	const spent = await tx
		.insert(spentToken)
		.values({ ballotId, token })
		.onConflictDoNothing()
		.returning({ ballotId: spentToken.ballotId });
	if (spent.length === 0) return "already";
	const votes = countsOf(found);
	await tx
		.update(ballot)
		.set(countColumns(found, { ...votes, [option]: votes[option]! + 1 }))
		.where(eq(ballot.id, ballotId));
	return "counted";
}

/** The heads of the voters who have not collected papers: as many votes can still be cast on paper in the room. */
export async function headsWithoutPapers(
	tx: PluginDb,
	ballotId: string,
): Promise<number> {
	const rows = await tx
		.select({ heads: voter.heads })
		.from(voter)
		.where(and(eq(voter.ballotId, ballotId), isNull(voter.issued)));
	return rows.reduce((sum, row) => sum + row.heads, 0);
}

export interface Closing {
	ballotId: string;
	/** The votes counted in the room: all of a ballot of the mode `counts`, those on paper in a secret one. */
	counts?: Counts | undefined;
	/** The counts by weight, `for/against/abstain`, for a ballot of the mode `counts`. */
	weightedVotes?: string | undefined;
	closedBy?: string | undefined;
	now: Temporal.Instant;
}

/** `too-many`: more votes on paper than voters without papers of their own. */
export type CloseOutcome =
	{ outcome: "closed"; ballot: BallotRow } | { outcome: "gone" | "too-many" };

/**
 * Closes a ballot and adds its votes up. What named a person goes with it, except for the votes of a named ballot:
 * the voters, the papers they collected and used, and the keys.
 */
export async function closeBallot(
	tx: PluginDb,
	{ ballotId, counts, weightedVotes, closedBy, now }: Closing,
): Promise<CloseOutcome> {
	const found = await lockOpen(tx, ballotId, "update");
	if (found === undefined) return { outcome: "gone" };
	let result: {
		heads: Votes;
		weightedVotes?: string | undefined;
		optionWeights?: Votes;
	};
	if (isNamed(found.mode)) {
		const votes = await tx
			.select({
				option: namedVote.option,
				heads: voter.heads,
				weight: voter.weight,
			})
			.from(namedVote)
			.innerJoin(
				voter,
				and(
					eq(voter.ballotId, namedVote.ballotId),
					eq(voter.personId, namedVote.personId),
				),
			)
			.where(eq(namedVote.ballotId, ballotId));
		const { heads, weights } = sumOf(optionsOf(found), votes);
		result = {
			heads,
			...(found.options === null
				? { weightedVotes: compactOf(weights) }
				: { optionWeights: weights }),
		};
		await tx.delete(voter).where(
			and(
				eq(voter.ballotId, ballotId),
				notExists(
					tx
						.select({ personId: namedVote.personId })
						.from(namedVote)
						.where(
							and(
								eq(namedVote.ballotId, voter.ballotId),
								eq(namedVote.personId, voter.personId),
							),
						),
				),
			),
		);
	} else {
		const room: Votes = counts ?? {};
		if (
			found.mode === "secret" &&
			totalOf(room) > (await headsWithoutPapers(tx, ballotId))
		) {
			return { outcome: "too-many" };
		}
		result = {
			heads: plus(countsOf(found), room),
			...(found.mode === "counts" ? { weightedVotes } : {}),
		};
		await tx.delete(spentToken).where(eq(spentToken.ballotId, ballotId));
		await tx.delete(voter).where(eq(voter.ballotId, ballotId));
	}
	const [closed] = await tx
		.update(ballot)
		.set({
			state: "closed",
			closedAt: now,
			closedBy: closedBy ?? null,
			...countColumns(found, result.heads),
			weightedVotes: result.weightedVotes ?? null,
			optionWeights: result.optionWeights ?? null,
			publicKey: null,
			sealedKey: null,
			written: found.motionId === null ? null : "pending",
		})
		.where(eq(ballot.id, ballotId))
		.returning();
	return { outcome: "closed", ballot: closed! };
}

/** Ends a ballot without a result; its votes are deleted. False when it is not open. */
export async function cancelBallot(
	tx: PluginDb,
	{
		ballotId,
		closedBy,
		now,
	}: { ballotId: string; closedBy?: string | undefined; now: Temporal.Instant },
): Promise<boolean> {
	const found = await lockOpen(tx, ballotId, "update");
	if (found === undefined) return false;
	await tx.delete(spentToken).where(eq(spentToken.ballotId, ballotId));
	await tx.delete(voter).where(eq(voter.ballotId, ballotId));
	await tx
		.update(ballot)
		.set({
			state: "cancelled",
			closedAt: now,
			closedBy: closedBy ?? null,
			...countColumns(found, noVotesOn(optionsOf(found))),
			publicKey: null,
			sealedKey: null,
		})
		.where(eq(ballot.id, ballotId));
	return true;
}

/** A ballot with its voters and named votes, as the views are made from it. */
export interface Loaded {
	ballot: BallotRow;
	voters: (VoterRow & { vote?: { option: string; byEditor: boolean } })[];
}

/** The ballots a condition picks, the newest first. */
export async function loadBallots(
	tx: PluginDb,
	of:
		| { ballotId: string }
		| { protocolId: string }
		| { subjectPlugin: PluginId; subjectRef: string },
): Promise<Loaded[]> {
	const ballots = await tx
		.select()
		.from(ballot)
		.where(
			"ballotId" in of
				? eq(ballot.id, of.ballotId)
				: "protocolId" in of
					? eq(ballot.protocolId, of.protocolId)
					: and(
							eq(ballot.subjectPlugin, of.subjectPlugin),
							eq(ballot.subjectRef, of.subjectRef),
						),
		)
		.orderBy(desc(ballot.openedAt), ballot.id);
	const loaded: Loaded[] = [];
	for (const row of ballots) {
		const voters = await tx
			.select()
			.from(voter)
			.leftJoin(
				namedVote,
				and(
					eq(namedVote.ballotId, voter.ballotId),
					eq(namedVote.personId, voter.personId),
				),
			)
			.where(eq(voter.ballotId, row.id))
			.orderBy(voter.personId);
		loaded.push({
			ballot: row,
			voters: voters.map(({ voter: found, named_vote: vote }) => ({
				...found,
				...(vote === null
					? {}
					: { vote: { option: vote.option, byEditor: vote.byEditor } }),
			})),
		});
	}
	return loaded;
}

/** How many heads have voted so far. */
export const votedHeads = ({ ballot: row, voters }: Loaded) =>
	isNamed(row.mode) && row.state === "open"
		? voters.reduce(
				(sum, entry) => sum + (entry.vote === undefined ? 0 : entry.heads),
				0,
			)
		: totalOf(countsOf(row));
