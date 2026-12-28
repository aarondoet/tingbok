/*
 * What follows from a resolution that is over: its motion, the approval of minutes, and its record in the next protocol
 * of the meeting type its kind names. Each step is done once, however often it is asked for.
 */
import {
	ActionAbort,
	type PluginDb,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
	compactCounts,
	insertRecord,
	type Names,
	recordedIn,
} from "./record.ts";
import { resolution, type Resolution } from "./schema.ts";
import { wallTimeAt } from "./times.ts";
import { type Ended, ENDED, numberOf } from "./types.ts";
import {
	type Engine,
	isStarted,
	lock,
	participantsOf,
	type Started,
} from "./voting.ts";

type Context = Pick<
	ServerContext,
	"db" | "logger" | "plugins" | "protocols" | "time"
>;

/** A resolution that is over. */
type Over = Started & { state: Ended; closedAt: string };
const isOver = (row: Resolution | undefined): row is Over =>
	row !== undefined && isStarted(row) && row.closedAt !== null;

export interface Minutes {
	/** Creates the motion of an accepted or declined resolution, and approves the minutes that it was about. */
	conclude(id: string): Promise<void>;
	/** Writes the resolution into the next protocol, once. Nothing happens while there is none. */
	record(id: string): Promise<void>;
	/** Writes everything that waits for a protocol of this meeting type. */
	recordWaiting(typeId: string): Promise<void>;
	/** Takes over which resolutions the public text of a protocol records. */
	compiled(protocol: { protocolId: string; typeId: string }): Promise<void>;
	/** A protocol is gone, and what it recorded waits for the next one. */
	deleted(protocolId: string): Promise<void>;
}

/** Who chose what in a vote by name, by the people they are now. */
export async function votersByOption(
	db: PluginDb,
	engine: Engine,
	row: Pick<Resolution, "id" | "ballotId">,
): Promise<Record<keyof Names, string[]>> {
	const by: Names = { for: [], against: [], abstain: [] };
	const votes = (await engine.votesOf(row.ballotId!)) ?? [];
	const chosen = new Map(votes.map((vote) => [vote.personId, vote.option]));
	for (const { personId, currentId } of await participantsOf(db, row.id)) {
		const option = chosen.get(personId) as keyof Names | undefined;
		if (option !== undefined) by[option].push(currentId);
	}
	return by;
}

export function createMinutes(
	ctx: Context,
	now: () => Temporal.Instant,
): Minutes {
	const engine = () => ctx.plugins.get("tingbok:ballots")!;
	const motions = () => ctx.plugins.get("builtin:motions")!;
	const people = () => ctx.plugins.get("builtin:people")!;

	/** The names for the minutes, where the kind wants them: as they are shown, and as a motion writes them. */
	const namesOf = async (
		db: PluginDb,
		row: Over,
	): Promise<{ shown: Names; written: Names } | undefined> => {
		if (!row.terms.names || row.result === null) return undefined;
		const shown: Names = { for: [], against: [], abstain: [] };
		const written: Names = { for: [], against: [], abstain: [] };
		const by = await votersByOption(db, engine(), row);
		for (const option of ["for", "against", "abstain"] as const) {
			for (const personId of by[option]) {
				const person = await people().getPerson({ personId });
				if (person === undefined) continue;
				shown[option].push(person.displayName);
				written[option].push(person.handle ?? person.displayName);
			}
		}
		return { shown, written };
	};

	const decidedAt = (row: Over) =>
		wallTimeAt(Temporal.Instant.from(row.closedAt), row.timeZone);

	const nextProtocol = async (typeId: string) => {
		const timeZone = await ctx.time.getTimezone({ typeId });
		const { protocols } = await ctx.protocols.find({
			typeId,
			status: "planned",
			dateFrom: now().toZonedDateTimeISO(timeZone).toPlainDate(),
			limit: 1,
		});
		return protocols[0]?.id;
	};

	const record = (id: string) =>
		ctx.db.transaction(async (tx) => {
			const row = await lock(tx, id);
			if (!isOver(row) || row.insertedIn !== null) return;
			const protocolId = await nextProtocol(row.terms.recordTypeId);
			if (protocolId === undefined) return;
			const names = await namesOf(tx, row);
			const byLink = (await participantsOf(tx, id)).filter(
				({ viaLink }) => viaLink,
			).length;
			await ctx.protocols.edit({
				protocolId,
				change: (draft) =>
					insertRecord(
						draft,
						{
							number: numberOf(row.number),
							title: row.title,
							body: row.body,
							date: decidedAt(row).toPlainDate().toString(),
							state: row.state,
							...(row.result === null ? {} : { result: row.result }),
							byLink,
							...(row.motionId === null ? {} : { motionId: row.motionId }),
							...(names === undefined ? {} : { names: names.shown }),
						},
						row.terms.heading,
					),
			});
			await tx
				.update(resolution)
				.set({ insertedIn: protocolId })
				.where(eq(resolution.id, id));
		});

	/** Another approval that came first stays, and a refusal by another plugin is final. */
	const approve = async ({ approves, number }: Over) => {
		const meetings = ctx.plugins.get("builtin:meetings");
		if (approves === null || meetings === undefined) return;
		if ((await meetings.approvalOf(approves))?.state !== "unapproved") return;
		try {
			await meetings.approveByCirculation(approves, numberOf(number));
		} catch (error) {
			if (!(error instanceof ActionAbort)) throw error;
			ctx.logger.warn({ approves }, "The minutes could not be approved");
		}
	};

	return {
		conclude: (id) =>
			ctx.db.transaction(async (tx) => {
				const row = await lock(tx, id);
				if (!isOver(row)) return;
				const { state } = row;
				if (state !== "accepted" && state !== "declined") return;
				if (state === "accepted") await approve(row);
				if (row.motionId !== null) return;
				const names = await namesOf(tx, row);
				const { motionId } = await motions().createOutside({
					key: id,
					typeId: row.typeId,
					decidedAt: decidedAt(row),
					status: state,
					body: `${row.title}\n\n${row.body}`.trim(),
					votes: names?.written ?? compactCounts(row.result!.counts),
					category: row.terms.category,
				});
				await tx
					.update(resolution)
					.set({ motionId })
					.where(eq(resolution.id, id));
			}),

		record,

		async recordWaiting(typeId) {
			const waiting = await ctx.db
				.select()
				.from(resolution)
				.where(
					and(
						inArray(resolution.state, [...ENDED]),
						isNull(resolution.insertedIn),
					),
				)
				.orderBy(asc(resolution.number));
			for (const { id, terms } of waiting) {
				if (terms?.recordTypeId === typeId) await record(id);
			}
		},

		async compiled({ protocolId, typeId }) {
			const tree = await ctx.protocols.readTree(protocolId, {
				version: "public",
			});
			const numbers = tree === undefined ? [] : [...recordedIn(tree)];
			const stands = numbers.map((number) => Number(number.slice(2)));
			await ctx.db.transaction(async (tx) => {
				const gone = (
					await tx
						.select()
						.from(resolution)
						.where(eq(resolution.recordedIn, protocolId))
				).filter(({ number }) => !stands.includes(number));
				// Whoever edits another meeting type cannot make a motion public by writing its record there.
				const added = (
					await tx
						.select()
						.from(resolution)
						.where(
							and(
								inArray(resolution.number, stands),
								inArray(resolution.state, [...ENDED]),
								isNull(resolution.recordedIn),
							),
						)
				).filter(({ terms }) => terms?.recordTypeId === typeId);
				for (const [rows, recorded] of [
					[gone, null],
					[added, protocolId],
				] as const) {
					for (const { id, motionId } of rows) {
						if (motionId !== null) {
							await motions().recordOutside({ motionId, protocolId: recorded });
						}
						await tx
							.update(resolution)
							.set({ recordedIn: recorded })
							.where(eq(resolution.id, id));
					}
				}
			});
		},

		async deleted(protocolId) {
			await ctx.db.transaction(async (tx) => {
				const rows = await tx
					.select()
					.from(resolution)
					.where(eq(resolution.recordedIn, protocolId));
				for (const { motionId } of rows) {
					if (motionId !== null) {
						await motions().recordOutside({ motionId, protocolId: null });
					}
				}
				await tx
					.update(resolution)
					.set({ recordedIn: null })
					.where(eq(resolution.recordedIn, protocolId));
			});
			const freed = await ctx.db
				.update(resolution)
				.set({ insertedIn: null })
				.where(eq(resolution.insertedIn, protocolId))
				.returning({ id: resolution.id });
			for (const { id } of freed) await record(id);
		},
	};
}
