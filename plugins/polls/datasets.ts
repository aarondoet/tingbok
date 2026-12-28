/*
 * The plugin's dataset (`ctx.datasets`): `polls`, one record for each poll that is over. Its age counts from its end. It
 * belongs to whoever started it and to everybody of the people directory who was asked, and can be deleted; the protocol
 * or the event that came out of it stays. Mail addresses and the names somebody entered themselves belong to nobody in
 * the directory, so they are in the export of a whole instance only.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, isNotNull, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { participant, type Participant, poll, type Poll } from "./schema.ts";
import { slotText } from "./slots.ts";
import { ANSWERS, KINDS } from "./types.ts";

const Option = v.object({
	id: v.string(),
	label: v.optional(v.string()),
	start: v.optional(v.string()),
	end: v.optional(v.string()),
});
const PollData = v.object({
	kind: v.picklist(KINDS),
	title: v.string(),
	body: v.string(),
	ownerId: v.string(),
	timeZone: v.string(),
	deadline: v.nullable(v.string()),
	options: v.array(Option),
	anonymous: v.boolean(),
	/** How often each option of an anonymous poll was chosen. */
	counts: v.nullable(v.record(v.string(), v.number())),
	chosen: v.nullable(v.string()),
	participants: v.array(
		v.object({
			personId: v.nullable(v.string()),
			address: v.nullable(v.string()),
			name: v.nullable(v.string()),
			answers: v.nullable(v.record(v.string(), v.picklist(ANSWERS))),
		}),
	),
});

type Row = { row: Poll; people: Participant[] };

async function withPeople(db: PluginDb, rows: Poll[]): Promise<Row[]> {
	const people = await db
		.select()
		.from(participant)
		.where(
			inArray(
				participant.pollId,
				rows.map(({ id }) => id),
			),
		)
		.orderBy(asc(participant.id));
	return rows.map((row) => ({
		row,
		people: people.filter(({ pollId }) => pollId === row.id),
	}));
}

const refOf = ({ row, people }: Row): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.endedAt!),
	owners: {
		person: people.flatMap(({ personId }) =>
			personId === null ? [] : [personId],
		),
		user: [row.ownerId],
	},
});

const isEnded = isNotNull(poll.endedAt);

export function registerDatasets(datasets: Datasets): void {
	datasets.register({
		name: "polls",
		label: m.dataset_polls,
		owners: ["person", "user"],
		schemaVersion: 1,
		schema: PollData,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(poll)
				.where(
					and(
						isEnded,
						cursor === undefined ? undefined : gt(poll.id, cursor),
						owner?.kind === "user" ? eq(poll.ownerId, owner.id) : undefined,
						owner?.kind === "person"
							? exists(
									db
										.select({ id: participant.id })
										.from(participant)
										.where(
											and(
												eq(participant.pollId, poll.id),
												eq(participant.personId, owner.id),
											),
										),
								)
							: undefined,
						olderThan === undefined
							? undefined
							: lt(
									poll.endedAt,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(poll.id))
				.limit(limit + 1);
			return {
				refs: (await withPeople(db, rows.slice(0, limit))).map(refOf),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(poll)
				.where(and(isEnded, inArray(poll.id, [...ids])));
			return (await withPeople(db, rows)).map(({ row, people }) => ({
				...refOf({ row, people }),
				createdAt: Temporal.Instant.from(row.createdAt),
				data: {
					kind: row.kind,
					title: row.title,
					body: row.body,
					ownerId: row.ownerId,
					timeZone: row.timeZone,
					deadline: row.deadline,
					options: row.options,
					anonymous: row.anonymous,
					counts: row.counts,
					chosen: row.chosen,
					participants: people.map(({ personId, address, name, answers }) => ({
						personId,
						address,
						name,
						answers,
					})),
				},
			}));
		},
		purge: {
			effect: "delete",
			async run(ids, { db }) {
				const removed = await db
					.delete(poll)
					.where(and(isEnded, inArray(poll.id, [...ids])))
					.returning({ id: poll.id });
				return removed.map(({ id }) => id);
			},
		},
		title: ({ data }) => data.title,
		// Whoever was asked could read the poll; what the others answered is about them.
		async disclose({ data }, { subject }) {
			const participants = data.participants.filter(
				({ personId }) =>
					personId !== null && subject.person?.includes(personId) === true,
			);
			return {
				data: { ...data, participants },
				others: data.participants.length - participants.length,
				internal: 0,
			};
		},
		summarize({ at, data }, options) {
			const nameOf = (id: string) => {
				const option = data.options.find((entry) => entry.id === id)!;
				return option.label ?? slotText(option as { id: string }, options);
			};
			const answered = data.participants.flatMap(({ answers }) =>
				Object.entries(answers ?? {}).map(
					([id, answer]) =>
						`${nameOf(id)}: ${ANSWER_TEXTS[answer]({}, options)}`,
				),
			);
			return summarySection(m.export_title({ at }, options), [
				[m.export_poll({}, options), data.title],
				[m.export_text({}, options), data.body],
				[m.export_answers({}, options), answered.join("\n")],
			]);
		},
	});
}

const ANSWER_TEXTS = {
	yes: m.answer_yes,
	maybe: m.answer_maybe,
	no: m.answer_no,
};
