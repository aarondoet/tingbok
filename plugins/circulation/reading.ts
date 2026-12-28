/*
 * What each reader sees of a resolution. A draft is for the editors of its meeting type. Later the people who take part
 * see it, and whoever may read the internal parts of the meeting type. Nobody learns how a vote goes while it runs, and
 * who voted how is for the readers of the internal parts alone.
 */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { ResolutionView } from "./actions.ts";
import { m } from "./i18n.gen.js";
import { votersByOption } from "./minutes.ts";
import {
	file,
	kind,
	participant,
	type Participant,
	resolution,
	type Resolution,
	type StoredFile,
} from "./schema.ts";
import { wallText, wallTimeAt } from "./times.ts";
import { type Counts, numberOf } from "./types.ts";
import { isStarted, participantsOf } from "./voting.ts";

export const PERMISSION_EDIT = "core:protocol.edit";
export const PERMISSION_TYPE = "core:meeting-type.manage";

/** The longest list of resolutions on the page. */
export const LIST_MAX = 200;

export interface Reader {
	/** May read the internal parts of the meeting type. */
	internal: boolean;
	editor: boolean;
	/** May end the vote in place of whoever started it. */
	manager: boolean;
	userId?: string | undefined;
	/** How they take part, if they do. */
	voter?: Participant | undefined;
}

export function createReading(ctx: ServerContext) {
	const people = () => ctx.plugins.get("builtin:people")!;
	const engine = () => ctx.plugins.get("tingbok:ballots")!;

	/** The person of whoever is signed in. */
	const ownPerson = async (): Promise<string | undefined> => {
		const { kind: who, id } = ctx.actor();
		if (who !== "user") return undefined;
		return (await ctx.asSystem(() => people().personOfUser(id!)))?.personId;
	};

	const takesPart = async (
		db: PluginDb,
		resolutionId: string,
	): Promise<Participant | undefined> => {
		const personId = await ownPerson();
		if (personId === undefined) return undefined;
		const [row] = await db
			.select()
			.from(participant)
			.where(
				and(
					eq(participant.resolutionId, resolutionId),
					eq(participant.currentId, personId),
				),
			)
			.orderBy(asc(participant.personId))
			.limit(1);
		return row;
	};

	const allows = (permission: string, typeId: string) =>
		ctx.permissions.allows({
			permission: permission as typeof PERMISSION_EDIT,
			resource: { typeId },
		});

	/** What whoever asks may do with a resolution; undefined when it does not exist for them. */
	const readerOf = async (
		db: PluginDb,
		row: Resolution,
	): Promise<Reader | undefined> => {
		const editor = await allows(PERMISSION_EDIT, row.typeId);
		if (row.state === "draft" && !editor) return undefined;
		const voter = await takesPart(db, row.id);
		const internal = (await ctx.types.readable()).some(
			({ id }) => id === row.typeId,
		);
		if (voter === undefined && !internal && !editor) return undefined;
		const actor = ctx.actor();
		return {
			internal,
			editor,
			manager: await allows(PERMISSION_TYPE, row.typeId),
			userId: actor.id,
			voter,
		};
	};

	const nameOf = async (personId: string) =>
		(await ctx.asSystem(() => people().getPerson({ personId })))?.displayName ??
		m.person_unknown();
	const namesOf = (ids: readonly string[]) => Promise.all(ids.map(nameOf));

	const typeNameOf = async (typeId: string) =>
		(await ctx.asSystem(() => ctx.protocols.getType(typeId)))?.name ?? typeId;

	const protocolName = async (protocolId: string) => {
		const found = await ctx.protocols.get(protocolId);
		return (
			found && {
				slug: found.slug,
				name:
					found.title ??
					m.protocol_name({ date: Temporal.PlainDate.from(found.date) }),
			}
		);
	};

	const filesOf = (db: PluginDb, resolutionId: string): Promise<StoredFile[]> =>
		db
			.select()
			.from(file)
			.where(eq(file.resolutionId, resolutionId))
			.orderBy(asc(file.name), asc(file.id));

	const byNumber = async (
		db: PluginDb,
		number: string,
	): Promise<Resolution | undefined> => {
		const [row] = await db
			.select()
			.from(resolution)
			.where(eq(resolution.number, Number(number.slice(2))));
		return row;
	};

	const viewOf = async (
		db: PluginDb,
		row: Resolution,
		reader: Reader,
	): Promise<ResolutionView> => {
		const { terms } = row;
		const timeZone =
			row.timeZone ?? (await ctx.time.getTimezone({ typeId: row.typeId }));
		const [stored] =
			terms !== null || row.kindId === null
				? []
				: await db.select().from(kind).where(eq(kind.id, row.kindId));
		const named = terms ?? stored?.terms;
		const everybody = await participantsOf(db, row.id);
		const running =
			row.state !== "open" || row.ballotId === null
				? undefined
				: await ctx.asSystem(() => engine().get(row.ballotId!));
		const ballot =
			running === undefined || reader.voter === undefined
				? undefined
				: await ctx.asSystem(() =>
						engine().forVoter({
							ballotId: row.ballotId!,
							personId: reader.voter!.personId,
						}),
					);
		const approved =
			row.approves === null ? undefined : await protocolName(row.approves);
		const isOver = row.closedAt !== null;
		const byLink = everybody.filter(({ viaLink }) => viaLink);
		const voters =
			isOver &&
			reader.internal &&
			terms?.mode === "named" &&
			row.result !== null &&
			row.ballotId !== null
				? await ctx.asSystem(() => votersByOption(db, engine(), row))
				: undefined;
		const comments = isOver
			? everybody.filter(({ comment }) => comment !== null)
			: [];
		return {
			id: numberOf(row.number),
			typeId: row.typeId,
			typeName: await typeNameOf(row.typeId),
			...(named === undefined ? {} : { kind: named.name }),
			title: row.title,
			body: row.body,
			state: row.state,
			deadline: row.deadline,
			timeZone,
			files: (await filesOf(db, row.id)).map(({ id, name, size }) => ({
				id,
				name,
				size,
			})),
			...(approved === undefined ? {} : { approves: approved }),
			...(isStarted(row)
				? {
						terms: {
							mode: row.terms.mode,
							changeable: row.terms.changeable,
							names: row.terms.names,
							unanimous: row.terms.unanimous,
							participation: row.terms.participation,
							category: row.terms.categoryLabel,
						},
					}
				: {}),
			...(running === undefined
				? {}
				: { turnout: { voted: running.voted, voters: running.heads } }),
			...(ballot === undefined ? {} : { ballot }),
			...(reader.voter === undefined
				? {}
				: { comment: reader.voter.comment ?? "" }),
			...(isOver
				? {
						result: {
							closedAt: wallText(
								wallTimeAt(Temporal.Instant.from(row.closedAt!), timeZone),
							),
							...(row.result === null ? {} : resultOf(row.result)),
							byLink: byLink.length,
							...(row.motionId === null ? {} : { motionId: row.motionId }),
						},
					}
				: {}),
			...(voters === undefined
				? {}
				: {
						voters: {
							for: await namesOf(voters.for),
							against: await namesOf(voters.against),
							abstain: await namesOf(voters.abstain),
						},
						linkVoters: await namesOf(byLink.map(({ currentId }) => currentId)),
					}),
			comments: await Promise.all(
				comments.map(async ({ currentId, comment }) => ({
					name: await nameOf(currentId),
					text: comment!,
				})),
			),
			mayEdit: row.state === "draft" && reader.editor,
			mayEnd:
				row.state === "open" &&
				(reader.manager || (reader.editor && reader.userId === row.startedBy)),
		};
	};

	return {
		allows,
		byNumber,
		filesOf,
		nameOf,
		namesOf,
		protocolName,
		readerOf,
		takesPart,
		typeNameOf,
		viewOf,

		/** The resolutions that whoever asks may see, those that still run first, then the newest. */
		async listed(db: PluginDb): Promise<{
			rows: { row: Resolution; voter: Participant | undefined }[];
			more: boolean;
			editable: { id: string; name: string }[];
		}> {
			const readable = await ctx.types.readable();
			const editable: { id: string; name: string }[] = [];
			for (const { id, name } of readable) {
				if (await allows(PERMISSION_EDIT, id)) editable.push({ id, name });
			}
			const personId = await ownPerson();
			const own =
				personId === undefined
					? []
					: await db
							.select()
							.from(participant)
							.where(eq(participant.currentId, personId))
							.orderBy(asc(participant.personId));
			const rows = await db
				.select()
				.from(resolution)
				.where(
					or(
						inArray(
							resolution.id,
							own.map(({ resolutionId }) => resolutionId),
						),
						and(
							ne(resolution.state, "draft"),
							inArray(
								resolution.typeId,
								readable.map(({ id }) => id),
							),
						),
						and(
							eq(resolution.state, "draft"),
							inArray(
								resolution.typeId,
								editable.map(({ id }) => id),
							),
						),
					),
				)
				.orderBy(desc(eq(resolution.state, "open")), desc(resolution.number))
				.limit(LIST_MAX + 1);
			return {
				rows: rows.slice(0, LIST_MAX).map((row) => ({
					row,
					voter: own.find(({ resolutionId }) => resolutionId === row.id),
				})),
				more: rows.length > LIST_MAX,
				editable,
			};
		},
	};
}
export type Reading = ReturnType<typeof createReading>;

/** The counts of a result, with the weights only where they decided. */
const resultOf = ({
	counts,
	weights,
	voters,
	reason,
}: NonNullable<Resolution["result"]>): {
	counts: Counts;
	voters: number;
	weights?: Counts;
	reason?: "participation" | "quorum";
} => ({
	counts,
	voters: voters.heads,
	...(weights === undefined ? {} : { weights }),
	...(reason === undefined ? {} : { reason }),
});
