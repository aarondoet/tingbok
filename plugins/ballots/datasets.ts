/*
 * The plugin's dataset (`ctx.datasets`): `votes`, one record for each vote of a closed named ballot. A secret
 * ballot has none: nothing about it names a person once it is closed. The age of a vote counts from the closing of
 * its ballot. It belongs to the voter and to everyone they represented, and can be deleted; the counts of the
 * ballot and the protocol stay.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	summarySection,
} from "@tingbok/plugin-sdk";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { optionLabel } from "./labels.ts";
import type { Option } from "./model.ts";
import { ballot, namedVote, voter } from "./schema.ts";

const VoteData = v.object({
	ballotId: v.string(),
	/** Null for a vote on the subject of another plugin. */
	protocolId: v.nullable(v.string()),
	motionId: v.nullable(v.string()),
	question: v.string(),
	/** Null in the export of a person who was only represented. */
	personId: v.nullable(v.string()),
	/** `for`, `against` or `abstain`, or the id of an option that another plugin gave, with its label. */
	option: v.string(),
	optionLabel: v.nullable(v.string()),
	byEditor: v.boolean(),
	heads: v.number(),
	weight: v.number(),
	represented: v.array(v.string()),
});

const votes = (db: PluginDb) =>
	db
		.select({ vote: namedVote, voter, ballot })
		.from(namedVote)
		.innerJoin(
			voter,
			and(
				eq(voter.ballotId, namedVote.ballotId),
				eq(voter.personId, namedVote.personId),
			),
		)
		.innerJoin(ballot, eq(ballot.id, namedVote.ballotId));
type Row = Awaited<ReturnType<typeof votes>>[number];

const refOf = (row: Row): DatasetRef => ({
	id: row.vote.id,
	at: row.ballot.closedAt!,
	owners: {
		person: [...new Set([row.vote.personId, ...row.voter.represented])],
		protocol: row.ballot.protocolId === null ? [] : [row.ballot.protocolId],
	},
});

const isClosed = eq(ballot.state, "closed");
const UUID = /^[0-9a-f-]{36}$/;

/** The rows of these records; an id that is none is left out. */
async function rowsOf(db: PluginDb, ids: readonly string[]): Promise<Row[]> {
	const wanted = ids.filter((id) => UUID.test(id));
	return votes(db).where(and(isClosed, inArray(namedVote.id, wanted)));
}

export function registerDatasets(datasets: Datasets): void {
	datasets.register({
		name: "votes",
		label: m.dataset_votes,
		owners: ["person", "protocol"],
		schemaVersion: 1,
		schema: VoteData,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await votes(db)
				.where(
					and(
						isClosed,
						cursor === undefined ? undefined : gt(namedVote.id, cursor),
						owner?.kind === "protocol"
							? eq(ballot.protocolId, owner.id)
							: undefined,
						olderThan === undefined
							? undefined
							: lt(ballot.closedAt, olderThan),
					),
				)
				.orderBy(asc(namedVote.id))
				.limit(limit + 1);
			// Who was represented is a list, so a page may answer fewer references than asked for, with a cursor.
			const refs = rows.slice(0, limit).map(refOf);
			return {
				refs: refs.filter(
					(ref) =>
						owner === undefined || ref.owners[owner.kind]!.includes(owner.id),
				),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.vote.id } : {}),
			};
		},
		async export(ids, { db }) {
			return (await rowsOf(db, ids)).map((row) => ({
				...refOf(row),
				data: {
					ballotId: row.ballot.id,
					protocolId: row.ballot.protocolId,
					motionId: row.ballot.motionId,
					question: row.ballot.question,
					personId: row.vote.personId,
					option: row.vote.option,
					optionLabel:
						row.ballot.options?.find(({ id }) => id === row.vote.option)
							?.label ?? null,
					byEditor: row.vote.byEditor,
					heads: row.voter.heads,
					weight: row.voter.weight,
					represented: row.voter.represented,
				},
			}));
		},
		purge: {
			effect: "delete",
			// The voter goes with the vote: only the vote kept them.
			async run(ids, { db }) {
				const rows = await rowsOf(db, ids);
				for (const { vote } of rows) {
					await db
						.delete(voter)
						.where(
							and(
								eq(voter.ballotId, vote.ballotId),
								eq(voter.personId, vote.personId),
							),
						);
				}
				return rows.map(({ vote }) => vote.id);
			},
		},
		async disclose({ data }, { subject }) {
			const isOwn = (id: string) => !!subject.person?.includes(id);
			const voted = data.personId !== null && isOwn(data.personId);
			const represented = data.represented.filter(isOwn);
			return {
				data: { ...data, personId: voted ? data.personId : null, represented },
				others: Number(!voted) + data.represented.length - represented.length,
				internal: 0,
			};
		},
		summarize({ at, data }, options) {
			return summarySection(
				data.personId === null
					? m.export_represented({ at }, options)
					: m.export_voted({ at }, options),
				[
					[m.export_question({}, options), data.question],
					[
						m.export_option({}, options),
						data.optionLabel ?? optionLabel(data.option as Option, options),
					],
					[m.export_motion({}, options), data.motionId],
					[m.export_protocol({}, options), data.protocolId],
					[m.export_weight({}, options), data.weight],
				],
			);
		},
	});
}
