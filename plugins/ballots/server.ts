import { defineServer, exportsFor, requireSystem } from "@tingbok/plugin-sdk";
import type {
	PluginDb,
	PluginExports,
	PluginId,
	ProtocolSummary,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import {
	type BallotView,
	castInput,
	castOutput,
	declared,
	type OpenProblem,
	PAPERS_MAX,
} from "./actions.ts";
import { registerDatasets } from "./datasets.ts";
import {
	type BallotRow,
	cancelBallot,
	castPaper,
	closeBallot,
	type Closing,
	countsOf,
	enterVote,
	issuePapers,
	type Loaded,
	loadBallots,
	openBallot,
	votedHeads,
	voteNamed,
	weightsOf,
} from "./engine.ts";
import manifest from "./manifest.ts";
import {
	areDistinct,
	compactOf,
	type Counts,
	isNamed,
	type Mode,
	NAMES_MAX,
	namesOf,
	type Option,
	voteTimeOf,
} from "./model.ts";
import { ballot, voter, type Written } from "./schema.ts";
import type {
	BallotEvent,
	BallotsExports,
	BallotSummary,
	Voter,
} from "./types.ts";

/** Running a vote writes into the protocol. */
const PERMISSION_EDIT = "core:protocol.edit";
const PERMISSION_READ = "core:protocol.read";

const LOCKED = ["publishing", "published"];

type Actor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};
type Person = NonNullable<
	Awaited<ReturnType<PluginExports["builtin:people"]["getPerson"]>>
>;

const eventOf = (row: BallotRow): BallotEvent => ({
	ballotId: row.id,
	...(row.protocolId === null ? {} : { protocolId: row.protocolId }),
	...(row.motionId === null ? {} : { motionId: row.motionId }),
	...(row.subjectPlugin === null ? {} : { plugin: row.subjectPlugin }),
	...(row.subjectRef === null ? {} : { ref: row.subjectRef }),
});

export default defineServer({
	manifest,
	actions: declared,
	pages: { "/votes": { load: "overview" } },
	setup: (ctx) => {
		registerDatasets(ctx.datasets);

		// Required dependencies: they run whenever this plugin does.
		const people = () => ctx.plugins.get("builtin:people")!;
		const attendance = () => ctx.plugins.get("builtin:attendance")!;
		const motions = () => ctx.plugins.get("builtin:motions")!;

		const eventSchema = v.object({
			ballotId: v.string(),
			protocolId: v.optional(v.string()),
			motionId: v.optional(v.string()),
			plugin: v.optional(
				v.custom<PluginId>((value) => typeof value === "string"),
			),
			ref: v.optional(v.string()),
		});
		const opened = ctx.events.define("ballot.opened", eventSchema);
		const closed = ctx.events.define("ballot.closed", eventSchema);
		const cancelled = ctx.events.define("ballot.cancelled", eventSchema);

		const rowOf = async (db: PluginDb, ballotId: string) => {
			const [row] = await db
				.select()
				.from(ballot)
				.where(eq(ballot.id, ballotId));
			return row;
		};

		/** Whether a ballot is one of the protocol the permission was checked for. */
		const isOf = async (
			db: PluginDb,
			{ protocol, ballot: ballotId }: { protocol: string; ballot: string },
		) => (await rowOf(db, ballotId))?.protocolId === protocol;

		/** The person of an account, if it has one. */
		const personOf = async (actor: Actor): Promise<string | undefined> =>
			actor.kind === "user"
				? (await people().personOfUser(actor.id!))?.personId
				: undefined;

		// -- Telling open pages ---------------------------------------------------------------------------

		const readsAllOf = async (protocolId: string) =>
			(await ctx.access.canEdit(protocolId)) ||
			(await ctx.access.canReadInternal(protocolId));
		ctx.live.define("protocol", {
			params: v.object({ protocolId: v.string() }),
			allow: ({ protocolId }) => readsAllOf(protocolId),
		});
		// Who reads only the public version must not learn of votes that are not theirs, so they have a topic apart.
		ctx.live.define("voter", {
			params: v.object({ personId: v.string() }),
			allow: async ({ personId }) => (await personOf(ctx.actor())) === personId,
		});

		const tellProtocol = async (db: PluginDb, protocolId: string | null) => {
			if (protocolId !== null) {
				await ctx.live.notify(db, "protocol", { protocolId });
			}
		};
		/** A ballot opened or ended: its voters learn of it as well. */
		const tellAll = async (
			db: PluginDb,
			protocolId: string | null,
			voters: readonly { personId: string }[],
		) => {
			await tellProtocol(db, protocolId);
			for (const { personId } of voters) {
				await ctx.live.notify(db, "voter", { personId });
			}
		};
		/** The voters of a ballot. Ending it deletes those who are not needed any more. */
		const votersOf = (db: PluginDb, ballotId: string) =>
			db
				.select({ personId: voter.personId })
				.from(voter)
				.where(eq(voter.ballotId, ballotId));

		/** What a motion lists for a person, as its proposers are written. */
		const writtenName = (person: Person) => person.handle ?? person.displayName;

		/**
		 * Who may vote in a protocol now, for the whole meeting (`undefined`) and on each of the given motions: the
		 * voters of its attendance at the time of the vote, with the people they hold a proxy for.
		 */
		const electoratesOf = async (
			{ id: protocolId, typeId, date }: ProtocolSummary,
			motionIds: readonly (string | undefined)[],
		) => {
			const now = Temporal.Now.instant();
			const voteTime = voteTimeOf(
				date,
				now,
				await ctx.time.getTimezone({ protocolId, typeId }),
			);
			const reached = await attendance().electorateNow(
				protocolId,
				motionIds.map((motionId) => ({
					...(voteTime === undefined ? {} : { time: voteTime }),
					...(motionId === undefined ? {} : { motionId }),
				})),
			);
			const known = new Map<string, Person>();
			for (const { person } of reached.flatMap((entry) => entry.voters)) {
				if (known.has(person.personId)) continue;
				known.set(person.personId, (await people().getPerson(person))!);
			}
			const electorates = reached.map(({ voters }) =>
				voters.map(
					({
						person,
						heads,
						weight,
						represented,
					}): Voter & { person: Person } => ({
						personId: person.personId,
						heads,
						weight,
						represented: represented.map((entry) => entry.personId),
						person: known.get(person.personId)!,
					}),
				),
			);
			return { now, voteTime, electorates };
		};

		const voterView = async (
			person: Person,
			{ heads, weight }: { heads: number; weight: number },
		) => ({
			personId: person.personId,
			name: person.displayName,
			heads,
			weight,
			hasAccount: (await people().userIdOf(person.personId)) !== undefined,
		});

		// -- What a reader sees ---------------------------------------------------------------------------

		/** What a voter of an open ballot may know of their own part in it. */
		const ownPart = (row: BallotRow, own: Loaded["voters"][number]) => ({
			personId: own.personId,
			heads: own.heads,
			status:
				own.vote === undefined && own.issued === null
					? ("open" as const)
					: ("done" as const),
			...(row.publicKey === null ? {} : { publicKey: row.publicKey }),
		});

		const viewOf = async (
			loaded: Loaded,
			{ personId, canEdit }: { personId: string | undefined; canEdit: boolean },
		): Promise<BallotView> => {
			const { ballot: row, voters } = loaded;
			const isOpen = row.state === "open";
			const own = voters.find((entry) => entry.personId === personId);
			const onDevices = row.mode === "named" || row.mode === "secret";
			const view: BallotView = {
				id: row.id,
				motionId: row.motionId!,
				question: row.question,
				mode: row.mode,
				state: row.state as "open" | "closed",
				...(row.voteTime === null ? {} : { voteTime: row.voteTime }),
				weighted: row.weighted,
				heads: row.heads,
				voted: votedHeads(loaded),
			};
			if (!isOpen) {
				return {
					...view,
					result: {
						// The ballots of a protocol are on motions, which have the options for, against and abstain.
						counts: countsOf(row) as Counts,
						...(row.weighted && row.weightedVotes !== null
							? { weightedVotes: row.weightedVotes }
							: {}),
					},
					written: row.written!,
				};
			}
			if (own !== undefined && onDevices) {
				view.mine = ownPart(row, own);
			}
			if (canEdit) {
				view.voters = [];
				for (const entry of voters) {
					const person = await people().getPerson(entry);
					if (person === undefined) continue;
					view.voters.push({
						...(await voterView(person, entry)),
						// The row's own person, also after a merge: it is what the vote is entered for.
						personId: entry.personId,
						status:
							entry.issued !== null
								? "papers"
								: entry.vote === undefined
									? "missing"
									: entry.vote.byEditor
										? "entered"
										: "voted",
						...(entry.vote?.byEditor === true
							? { option: entry.vote.option as Option }
							: {}),
					});
				}
				view.voters.sort((a, b) => a.name.localeCompare(b.name));
			}
			return view;
		};

		ctx.actions.define("overview", {
			...declared.overview,
			permission: PERMISSION_READ,
			protocol: "protocol",
			handler: async ({ protocol }, { db, actor }) => {
				const summary = await ctx.protocols.get(protocol);
				if (summary === undefined) {
					return { live: false, canEdit: false, readsAll: false, ballots: [] };
				}
				const canEdit = await ctx.access.canEdit(protocol);
				const readsAll = await readsAllOf(protocol);
				const personId = await personOf(actor);
				const ballots: BallotView[] = [];
				for (const loaded of await loadBallots(db, { protocolId: protocol })) {
					if (loaded.ballot.state === "cancelled") continue;
					// Who reads only the public version sees the ballots they vote in, and no others.
					if (
						!readsAll &&
						!loaded.voters.some((entry) => entry.personId === personId)
					) {
						continue;
					}
					ballots.push(await viewOf(loaded, { personId, canEdit }));
				}
				return {
					slug: summary.slug,
					live: !LOCKED.includes(summary.status),
					canEdit,
					readsAll,
					...(personId === undefined ? {} : { personId }),
					ballots,
				};
			},
		});

		// -- Opening --------------------------------------------------------------------------------------

		ctx.actions.define("prepare", {
			...declared.prepare,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async ({ protocol }) => {
				const summary = (await ctx.protocols.get(protocol))!;
				const listed = await motions().motionsIn(protocol);
				const open = listed.filter(({ status }) => status === undefined);
				const { electorates } = await electoratesOf(summary, [
					undefined,
					...open.map(({ motionId }) => motionId),
				]);
				const [voters, ...byMotion] = await Promise.all(
					electorates.map((electorate) =>
						Promise.all(
							electorate.map((entry) => voterView(entry.person, entry)),
						),
					),
				);
				const text = JSON.stringify(voters);
				return {
					locked: LOCKED.includes(summary.status),
					motions: listed.map(({ status, ...motion }) => {
						const own =
							byMotion[
								open.findIndex(({ motionId }) => motionId === motion.motionId)
							];
						return {
							...motion,
							decided: status !== undefined,
							...(own === undefined || JSON.stringify(own) === text
								? {}
								: { voters: own }),
						};
					}),
					voters: voters!,
				};
			},
		});

		/** Why these voters cannot vote this way. */
		const problemOf = (
			mode: Mode,
			voters: readonly (Voter & { person: Person })[],
			weighted: boolean,
		): OpenProblem | undefined => {
			if (mode === "counts") return undefined;
			if (voters.length === 0) return "no-voters";
			if (mode === "secret") {
				if (weighted) return "weighted";
				return voters.some((entry) => entry.heads > PAPERS_MAX)
					? "too-many-proxies"
					: undefined;
			}
			if (voters.length > NAMES_MAX) return "too-many-voters";
			return areDistinct(voters.map(({ person }) => writtenName(person)))
				? undefined
				: "same-name";
		};

		ctx.actions.define("open", {
			...declared.open,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async ({ protocol, motion, mode }, { db, actor }) => {
				const summary = (await ctx.protocols.get(protocol))!;
				if (LOCKED.includes(summary.status)) return { problem: "locked" };
				const found = (await motions().motionsIn(protocol)).find(
					(entry) => entry.motionId === motion,
				);
				if (found === undefined) return { problem: "gone" };
				if (found.status !== undefined) return { problem: "decided" };
				const { now, voteTime, electorates } = await electoratesOf(summary, [
					motion,
				]);
				const voters = electorates[0]!;
				const problem = problemOf(mode, voters, found.weighted);
				if (problem !== undefined) return { problem };
				const ballotId = await openBallot(db, ctx.secrets, {
					subject: { kind: "motion", protocolId: protocol, motionId: motion },
					question: found.body,
					mode,
					voters,
					weighted: found.weighted,
					voteTime,
					openedBy: actor.id,
					now,
				});
				if (ballotId === undefined) return { problem: "already-open" };
				await opened.emit(db, {
					ballotId,
					protocolId: protocol,
					motionId: motion,
				});
				await tellAll(db, protocol, voters);
				await ctx.audit.write(db, {
					action: "ballot.opened",
					subject: protocol,
					data: { motion, mode },
				});
				return {};
			},
		});

		// -- Voting ---------------------------------------------------------------------------------------

		ctx.actions.define("vote", {
			...declared.vote,
			permission: PERMISSION_READ,
			protocol: "protocol",
			handler: async (input, { db, actor }) => {
				const personId = await personOf(actor);
				if (personId === undefined) return { outcome: "not-a-voter" };
				if (!(await isOf(db, input))) return { outcome: "closed" };
				const outcome = await voteNamed(db, {
					ballotId: input.ballot,
					personId,
					option: input.option,
				});
				if (outcome === "counted") await tellProtocol(db, input.protocol);
				return { outcome };
			},
		});

		ctx.actions.define("enter", {
			...declared.enter,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async (input, { db }) => {
				if (!(await isOf(db, input))) return { outcome: "closed" };
				const outcome = await enterVote(db, {
					ballotId: input.ballot,
					personId: input.person,
					option: input.option,
				});
				if (outcome === "counted") await tellProtocol(db, input.protocol);
				return { outcome };
			},
		});

		// Nothing is logged, audited or told to open pages when somebody collects papers or uses one: a time would help
		// to match them.
		ctx.actions.define("papers", {
			...declared.papers,
			permission: PERMISSION_READ,
			protocol: "protocol",
			handler: async (input, { db, actor }) => {
				const personId = await personOf(actor);
				if (personId === undefined) return { outcome: "not-a-voter" };
				if (!(await isOf(db, input))) return { outcome: "closed" };
				return issuePapers(db, ctx.secrets, {
					ballotId: input.ballot,
					personId,
					blinded: input.blinded,
				});
			},
		});

		/*
		 * The votes of a secret ballot. The route is public, because the browser sends them without its session: the
		 * signature on the paper is what lets a vote count. There is no limit per address, since counting one would
		 * store the address of a voter with the time of the vote.
		 */
		ctx.routes.add({
			method: "POST",
			path: "/cast",
			auth: "public",
			input: castInput,
			output: castOutput,
			handler: async ({ ballot: ballotId, ...paper }, { db }) => ({
				outcome: await castPaper(db, { ballotId, ...paper }),
			}),
		});

		// -- Closing --------------------------------------------------------------------------------------

		/** Closes a ballot and tells everyone; what follows from it happens after the change is stored. */
		const close = async (db: PluginDb, closing: Closing) => {
			const voters = await votersOf(db, closing.ballotId);
			const result = await closeBallot(db, closing);
			if (result.outcome === "closed") {
				await closed.emit(db, eventOf(result.ballot));
				await tellAll(db, result.ballot.protocolId, voters);
			}
			return result;
		};

		ctx.actions.define("close", {
			...declared.close,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async (input, { db, actor }) => {
				if (!(await isOf(db, input))) return { outcome: "gone" };
				const result = await close(db, {
					ballotId: input.ballot,
					counts: input.counts,
					weightedVotes: input.weightedVotes,
					closedBy: actor.id,
					now: Temporal.Now.instant(),
				});
				if (result.outcome === "closed") {
					await ctx.audit.write(db, {
						action: "ballot.closed",
						subject: input.protocol,
						data: {
							motion: result.ballot.motionId,
							mode: result.ballot.mode,
							votes: compactOf(countsOf(result.ballot)),
						},
					});
				}
				return { outcome: result.outcome };
			},
		});

		const cancel = async (
			db: PluginDb,
			ballotId: string,
			closedBy?: string,
		) => {
			const now = Temporal.Now.instant();
			const voters = await votersOf(db, ballotId);
			if (!(await cancelBallot(db, { ballotId, closedBy, now }))) return false;
			const row = (await rowOf(db, ballotId))!;
			await cancelled.emit(db, eventOf(row));
			await tellAll(db, row.protocolId, voters);
			return true;
		};

		ctx.actions.define("cancel", {
			...declared.cancel,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async (input, { db, actor }) => {
				if (
					!(await isOf(db, input)) ||
					!(await cancel(db, input.ballot, actor.id))
				) {
					return { outcome: "gone" };
				}
				await ctx.audit.write(db, {
					action: "ballot.cancelled",
					subject: input.protocol,
				});
				return { outcome: "done" };
			},
		});

		// -- The result in the protocol -------------------------------------------------------------------

		/** The votes as the motion lists them: names of a named ballot, else the counts. */
		const votesOf = async ({ ballot: row, voters }: Loaded) => {
			if (!isNamed(row.mode)) return compactOf(countsOf(row));
			const votes = [];
			for (const { personId, vote } of voters) {
				const person = await people().getPerson({ personId });
				votes.push({
					// Closing keeps only the voters who voted.
					option: vote!.option as Option,
					name: person === undefined ? personId : writtenName(person),
				});
			}
			return namesOf(votes);
		};

		/**
		 * Writes the result of a closed ballot into its motion, once. A protocol that takes no more changes, or lost
		 * the motion, leaves the result `failed`; anything else is thrown and tried again. Runs in a transaction: the
		 * lock on the ballot makes two attempts at the same time wait for each other.
		 */
		const writeResult = async (
			db: PluginDb,
			ballotId: string,
		): Promise<boolean> => {
			await db
				.select({ id: ballot.id })
				.from(ballot)
				.where(eq(ballot.id, ballotId))
				.for("no key update");
			const [loaded] = await loadBallots(db, { ballotId });
			if (loaded === undefined || loaded.ballot.written === null) return false;
			const { ballot: row } = loaded;
			if (row.written === "written") return true;
			const protocolId = row.protocolId!;
			const summary = await ctx.protocols.get(protocolId);
			let written: Written = "failed";
			if (summary !== undefined && summary.status !== "published") {
				const { found } = await motions().recordVote({
					protocolId,
					motionId: row.motionId!,
					votes: await votesOf(loaded),
					// Named votes get their weights from the attendance, like any vote of a motion.
					...(isNamed(row.mode) || row.weightedVotes === null
						? {}
						: { weightedVotes: row.weightedVotes }),
					...(row.voteTime === null ? {} : { time: row.voteTime }),
				});
				if (found) written = "written";
			}
			await db.update(ballot).set({ written }).where(eq(ballot.id, ballotId));
			await tellProtocol(db, protocolId);
			return written === "written";
		};

		// The page asks for this itself once the ballot is closed (`write`), since an event can take a minute to
		// arrive. The event writes the result when nobody did.
		ctx.hooks.after("tingbok:ballots/ballot.closed", async ({ ballotId }) => {
			await ctx.db.transaction((tx) => writeResult(tx, ballotId));
		});

		ctx.actions.define("write", {
			...declared.write,
			permission: PERMISSION_EDIT,
			protocol: "protocol",
			handler: async (input, { db }) => ({
				written:
					(await isOf(db, input)) &&
					// The voters decided: the result is written the same whoever asks for it.
					(await ctx.asSystem(() => writeResult(db, input.ballot))),
			}),
		});

		// A deleted protocol keeps no ballots.
		ctx.hooks.after("protocol.delete", async ({ protocolId }) => {
			await ctx.db.delete(ballot).where(eq(ballot.protocolId, protocolId));
		});

		// -- Ballots that close by themselves -------------------------------------------------------------

		ctx.jobs.define<{ ballotId: string }>("close-due", async ({ ballotId }) => {
			await ctx.db.transaction((tx) =>
				close(tx, { ballotId, now: Temporal.Now.instant() }),
			);
		});
		const scheduleClosing = (ballotId: string, closesAt: Temporal.Instant) =>
			ctx.jobs.enqueue(
				"close-due",
				{ ballotId },
				{ key: ballotId, startAfter: closesAt },
			);
		// The job is queued as soon as the ballot is stored; the event does it again in case that got lost.
		ctx.hooks.after("tingbok:ballots/ballot.opened", async ({ ballotId }) => {
			const row = await rowOf(ctx.db, ballotId);
			if (row?.state !== "open" || row.closesAt === null) return;
			await scheduleClosing(ballotId, row.closesAt);
		});

		// -- The engine for other plugins -----------------------------------------------------------------

		const summaryOf = (loaded: Loaded): BallotSummary => {
			const { ballot: row } = loaded;
			const weights = weightsOf(row);
			return {
				ballotId: row.id,
				state: row.state,
				mode: row.mode,
				...(row.changeable ? { changeable: true } : {}),
				...(row.options === null ? {} : { options: row.options }),
				heads: row.heads,
				weight: row.weight,
				voted: votedHeads(loaded),
				...(row.publicKey === null ? {} : { publicKey: row.publicKey }),
				...(row.state === "closed"
					? {
							result: {
								counts: countsOf(row),
								...(weights === undefined ? {} : { weights }),
							},
						}
					: {}),
			};
		};

		// Only the plugin that runs a vote knows who may open it, vote in it and read it.
		const engine = () => requireSystem(ctx, "The ballot engine");
		return exportsFor((caller): BallotsExports => ({
			open: async ({ ref, ...input }) => {
				engine();
				const ballotId = await ctx.db.transaction(async (tx) => {
					const id = await openBallot(tx, ctx.secrets, {
						...input,
						subject: { kind: "other", plugin: caller, ref },
						now: Temporal.Now.instant(),
					});
					if (id !== undefined) {
						await opened.emit(tx, { ballotId: id, plugin: caller, ref });
					}
					return id;
				});
				if (ballotId === undefined) return undefined;
				if (input.closesAt !== undefined) {
					await scheduleClosing(ballotId, input.closesAt);
				}
				return { ballotId };
			},
			get: async (ballotId) => {
				engine();
				const [loaded] = await loadBallots(ctx.db, { ballotId });
				return loaded === undefined ? undefined : summaryOf(loaded);
			},
			find: async (ref) => {
				engine();
				const found = await loadBallots(ctx.db, {
					subjectPlugin: caller,
					subjectRef: ref,
				});
				return found.map(summaryOf);
			},
			forVoter: async ({ ballotId, personId }) => {
				engine();
				const [loaded] = await loadBallots(ctx.db, { ballotId });
				if (loaded === undefined) return undefined;
				const { ballot: row, voters } = loaded;
				const own = voters.find((entry) => entry.personId === personId);
				if (own === undefined || row.state !== "open") return undefined;
				if (row.mode !== "named" && row.mode !== "secret") return undefined;
				return {
					ballotId,
					mode: row.mode,
					...(row.options === null ? {} : { options: row.options }),
					...ownPart(row, own),
					...(row.changeable
						? {
								changeable: true,
								...(own.vote === undefined ? {} : { choice: own.vote.option }),
							}
						: {}),
				};
			},
			vote: async (input) => {
				engine();
				return ctx.db.transaction((tx) => voteNamed(tx, input));
			},
			votesOf: async (ballotId) => {
				engine();
				const [loaded] = await loadBallots(ctx.db, { ballotId });
				if (loaded?.ballot.mode !== "named") return undefined;
				if (loaded.ballot.state !== "closed") return undefined;
				// Closing keeps only the voters who voted.
				return loaded.voters.map(({ personId, vote }) => ({
					personId,
					option: vote!.option,
				}));
			},
			issue: async (input) => {
				engine();
				return ctx.db.transaction((tx) => issuePapers(tx, ctx.secrets, input));
			},
			cast: async (input) => {
				engine();
				return ctx.db.transaction((tx) => castPaper(tx, input));
			},
			close: async (ballotId) => {
				engine();
				const result = await ctx.db.transaction((tx) =>
					close(tx, { ballotId, now: Temporal.Now.instant() }),
				);
				return result.outcome;
			},
			cancel: async (ballotId) => {
				engine();
				return ctx.db.transaction((tx) => cancel(tx, ballotId));
			},
		}));
	},
});
