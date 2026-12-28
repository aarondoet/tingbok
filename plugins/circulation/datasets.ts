/*
 * The plugin's dataset (`ctx.datasets`): `resolutions`, one record for each resolution that is over. Its age counts
 * from its end. It belongs to its meeting type and to everybody who took part, and can be deleted with its files; its
 * motion and its record in the minutes stay. The votes by name are a dataset of the voting plugin.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	type Storage,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, isNotNull, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { compactCounts } from "./record.ts";
import {
	file,
	participant,
	type Participant,
	resolution,
	type Resolution,
} from "./schema.ts";
import { ENDED, numberOf } from "./types.ts";

const ResolutionData = v.object({
	number: v.string(),
	typeId: v.string(),
	kind: v.string(),
	title: v.string(),
	body: v.string(),
	state: v.picklist(ENDED),
	deadline: v.string(),
	timeZone: v.string(),
	/** For, against and abstained; null for a resolution that was withdrawn. */
	votes: v.nullable(v.string()),
	motionId: v.nullable(v.string()),
	participants: v.array(
		v.object({
			personId: v.string(),
			viaLink: v.boolean(),
			comment: v.nullable(v.string()),
		}),
	),
});

type Row = { row: Resolution; voters: Participant[] };

export const fileKey = (id: string): string => `files/${id}`;

/** Deletes a resolution with everything that belongs to it. The files go last, when nothing else can fail. */
export async function removeResolutions(
	db: PluginDb,
	storage: Pick<Storage, "delete">,
	ids: readonly string[],
	{ keepFiles = false }: { keepFiles?: boolean } = {},
): Promise<string[]> {
	const files = await db
		.select({ id: file.id })
		.from(file)
		.where(inArray(file.resolutionId, [...ids]));
	const removed = await db
		.delete(resolution)
		.where(inArray(resolution.id, [...ids]))
		.returning({ id: resolution.id });
	if (!keepFiles) {
		for (const { id } of files) await storage.delete(fileKey(id));
	}
	return removed.map(({ id }) => id);
}

async function withVoters(db: PluginDb, rows: Resolution[]): Promise<Row[]> {
	const voters = await db
		.select()
		.from(participant)
		.where(
			inArray(
				participant.resolutionId,
				rows.map(({ id }) => id),
			),
		)
		.orderBy(asc(participant.currentId), asc(participant.personId));
	return rows.map((row) => ({
		row,
		voters: voters.filter(({ resolutionId }) => resolutionId === row.id),
	}));
}

const refOf = ({ row, voters }: Row): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.closedAt!),
	owners: {
		person: [...new Set(voters.map(({ currentId }) => currentId))],
		meetingType: [row.typeId],
	},
});

const isOver = isNotNull(resolution.closedAt);

export function registerDatasets(datasets: Datasets, storage: Storage): void {
	datasets.register({
		name: "resolutions",
		label: m.dataset_resolutions,
		owners: ["person", "meetingType"],
		schemaVersion: 1,
		schema: ResolutionData,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(resolution)
				.where(
					and(
						isOver,
						cursor === undefined ? undefined : gt(resolution.id, cursor),
						owner?.kind === "meetingType"
							? eq(resolution.typeId, owner.id)
							: undefined,
						owner?.kind === "person"
							? exists(
									db
										.select({ id: participant.id })
										.from(participant)
										.where(
											and(
												eq(participant.resolutionId, resolution.id),
												eq(participant.currentId, owner.id),
											),
										),
								)
							: undefined,
						olderThan === undefined
							? undefined
							: lt(
									resolution.closedAt,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(resolution.id))
				.limit(limit + 1);
			return {
				refs: (await withVoters(db, rows.slice(0, limit))).map(refOf),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(resolution)
				.where(and(isOver, inArray(resolution.id, [...ids])));
			return (await withVoters(db, rows)).map((found) => ({
				...refOf(found),
				createdAt: Temporal.Instant.from(found.row.createdAt),
				data: {
					number: numberOf(found.row.number),
					typeId: found.row.typeId,
					kind: found.row.terms!.name,
					title: found.row.title,
					body: found.row.body,
					state: found.row.state as (typeof ENDED)[number],
					deadline: found.row.deadline,
					timeZone: found.row.timeZone!,
					votes: found.row.result && compactCounts(found.row.result.counts),
					motionId: found.row.motionId,
					participants: found.voters.map(({ currentId, viaLink, comment }) => ({
						personId: currentId,
						viaLink,
						comment,
					})),
				},
			}));
		},
		purge: {
			effect: "delete",
			async run(ids, { db, dryRun }) {
				const over = await db
					.select({ id: resolution.id })
					.from(resolution)
					.where(and(isOver, inArray(resolution.id, [...ids])));
				return removeResolutions(
					db,
					storage,
					over.map(({ id }) => id),
					{ keepFiles: dryRun },
				);
			},
		},
		title: ({ data }) => `${data.number} ${data.title}`,
		// Whoever took part could read the text and the result.
		async disclose({ data }, { subject }) {
			const participants = data.participants.filter(
				({ personId }) => subject.person?.includes(personId) === true,
			);
			return {
				data: { ...data, participants },
				others: data.participants.length - participants.length,
				internal: 0,
			};
		},
		summarize({ at, data }, options) {
			return summarySection(m.export_title({ at }, options), [
				[m.export_resolution({}, options), `${data.number} ${data.title}`],
				[m.export_text({}, options), data.body],
				...data.participants.map(
					({ comment }) => [m.export_comment({}, options), comment] as const,
				),
			]);
		},
	});
}
