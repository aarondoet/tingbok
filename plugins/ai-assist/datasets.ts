/*
 * The plugin's datasets (`ctx.datasets`). `recordings` and `suggestions` live until their protocol is published, and 30
 * days at most. They are not in the export of the instance: a copy there would outlive them. `confirmations` says who
 * has read a notice, and when.
 */
import {
	type DatasetDefinition,
	type DatasetPage,
	type DatasetQuery,
	type DatasetRef,
	type PluginDb,
	type ServerContext,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import * as v from "valibot";
import { removeAudio } from "./audio.ts";
import { m } from "./i18n.gen.js";
import {
	confirmation,
	passage,
	recording,
	type Recording,
	suggestion,
	type Suggestion,
} from "./schema.ts";
import { SOURCES } from "./types.ts";

const RecordingData = v.object({
	protocolId: v.string(),
	typeId: v.string(),
	/** The name of the file, and the length of the recording. */
	name: v.string(),
	seconds: v.number(),
	/** Who uploaded it and confirmed that everybody present agreed. */
	userId: v.string(),
	/** Null where it was left out. */
	transcript: v.nullable(
		v.array(v.object({ at: v.number(), text: v.string() })),
	),
});
const SuggestionData = v.object({
	protocolId: v.string(),
	typeId: v.string(),
	source: v.picklist(SOURCES),
	/** Who asked for it. */
	userId: v.string(),
	/** Null where it was left out. */
	text: v.nullable(v.string()),
});
const ConfirmationData = v.object({
	/** The SHA-256 of the notice. */
	notice: v.string(),
});

const refOf = (row: Recording | Suggestion): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.createdAt),
	owners: {
		user: [row.userId],
		protocol: [row.protocolId],
		meetingType: [row.typeId],
	},
});

/** One page of a table whose rows belong to an account, a protocol and a meeting type. */
async function pageOf(
	table: typeof recording | typeof suggestion,
	{ cursor, limit, owner, olderThan }: DatasetQuery,
	db: PluginDb,
): Promise<DatasetPage> {
	const columns = {
		user: table.userId,
		protocol: table.protocolId,
		meetingType: table.typeId,
	};
	const rows = await db
		.select()
		.from(table)
		.where(
			and(
				cursor === undefined ? undefined : gt(table.id, cursor),
				owner === undefined
					? undefined
					: eq(columns[owner.kind as keyof typeof columns], owner.id),
				olderThan === undefined
					? undefined
					: lt(
							table.createdAt,
							olderThan.toString({ smallestUnit: "millisecond" }),
						),
			),
		)
		.orderBy(asc(table.id))
		.limit(limit + 1);
	return {
		refs: rows.slice(0, limit).map((row) => refOf(row as Recording)),
		...(rows.length > limit ? { cursor: rows[limit - 1]!.id } : {}),
	};
}

const OWNERS = ["user", "protocol", "meetingType"] as const;

export function registerDatasets({
	datasets,
	storage,
	access,
}: Pick<ServerContext, "datasets" | "storage" | "access">): void {
	const recordings: DatasetDefinition<typeof RecordingData> = {
		name: "recordings",
		label: m.dataset_recordings,
		owners: OWNERS,
		schemaVersion: 1,
		schema: RecordingData,
		bulkExport: false,
		list: (query, { db }) => pageOf(recording, query, db),
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(recording)
				.where(inArray(recording.id, [...ids]));
			const passages = await db
				.select()
				.from(passage)
				.where(inArray(passage.recordingId, [...ids]))
				.orderBy(asc(passage.part), asc(passage.place));
			return rows.map((row) => ({
				...refOf(row),
				data: {
					protocolId: row.protocolId,
					typeId: row.typeId,
					name: row.name,
					seconds: row.seconds,
					userId: row.userId,
					transcript: passages
						.filter(({ recordingId }) => recordingId === row.id)
						.map(({ at, text }) => ({ at, text })),
				},
			}));
		},
		purge: {
			effect: "delete",
			async run(ids, { db, dryRun }) {
				const removed = await db
					.delete(recording)
					.where(inArray(recording.id, [...ids]))
					.returning();
				if (!dryRun) {
					for (const { id: recordingId, protocolId } of removed) {
						await removeAudio(storage, { protocolId, recordingId });
					}
				}
				return removed.map(({ id }) => id);
			},
		},
		title: ({ data }) => data.name,
		// The account uploaded it. What was said is about everybody who was there.
		disclose: async ({ data }) => ({
			data: { ...data, transcript: null },
			others: data.transcript!.length,
			internal: 0,
		}),
		summarize: ({ at, data }, options) =>
			summarySection(m.recording_uploaded({}, options), [
				[m.data_at({}, options), m.data_time({ at }, options)],
				[m.data_file({}, options), data.name],
			]),
	};
	const suggestions: DatasetDefinition<typeof SuggestionData> = {
		name: "suggestions",
		label: m.dataset_suggestions,
		owners: OWNERS,
		schemaVersion: 1,
		schema: SuggestionData,
		bulkExport: false,
		list: (query, { db }) => pageOf(suggestion, query, db),
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(suggestion)
				.where(inArray(suggestion.id, [...ids]));
			return rows.map((row) => ({
				...refOf(row),
				data: {
					protocolId: row.protocolId,
					typeId: row.typeId,
					source: row.source,
					userId: row.userId,
					text: row.text,
				},
			}));
		},
		purge: {
			effect: "delete",
			async run(ids, { db }) {
				const removed = await db
					.delete(suggestion)
					.where(inArray(suggestion.id, [...ids]))
					.returning({ id: suggestion.id });
				return removed.map(({ id }) => id);
			},
		},
		// The text may be of an internal part, and only its protocol says who reads that.
		disclose: async ({ data }) =>
			(await access.canReadInternal(data.protocolId))
				? { data, others: 0, internal: 0 }
				: { data: { ...data, text: null }, others: 0, internal: 1 },
		summarize: ({ at, data }, options) =>
			summarySection(m.suggestion_requested({}, options), [
				[m.data_at({}, options), m.data_time({ at }, options)],
				[m.data_text({}, options), data.text],
			]),
	};
	const confirmations: DatasetDefinition<typeof ConfirmationData> = {
		name: "confirmations",
		label: m.dataset_confirmations,
		owners: ["user"],
		schemaVersion: 1,
		schema: ConfirmationData,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(confirmation)
				.where(
					and(
						cursor === undefined ? undefined : gt(confirmation.userId, cursor),
						owner === undefined ? undefined : eq(confirmation.userId, owner.id),
						olderThan === undefined
							? undefined
							: lt(
									confirmation.at,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(confirmation.userId))
				.limit(limit + 1);
			return {
				refs: rows.slice(0, limit).map(({ userId, at }) => ({
					id: userId,
					at: Temporal.Instant.from(at),
					owners: { user: [userId] },
				})),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.userId } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(confirmation)
				.where(inArray(confirmation.userId, [...ids]));
			return rows.map(({ userId, at, notice }) => ({
				id: userId,
				at: Temporal.Instant.from(at),
				owners: { user: [userId] },
				data: { notice },
			}));
		},
		purge: {
			effect: "delete",
			async run(ids, { db }) {
				const removed = await db
					.delete(confirmation)
					.where(inArray(confirmation.userId, [...ids]))
					.returning({ id: confirmation.userId });
				return removed.map(({ id }) => id);
			},
		},
		disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		summarize: ({ at }, options) =>
			summarySection(m.notice_confirmed({}, options), [
				[m.data_at({}, options), m.data_time({ at }, options)],
			]),
	};
	datasets.register(recordings);
	datasets.register(suggestions);
	datasets.register(confirmations);
}
