/*
 * The plugin's datasets (`ctx.datasets`): `meetings` (a meeting block and the protocol it planned) and
 * `approvals` (the approval of a protocol's minutes). A meeting's age counts from its date, an approval's from
 * the date of its protocol; both start with the day in the plugin's time zone.
 */
import type {
	DatasetPage,
	DatasetQuery,
	DatasetRef,
	Datasets,
	PluginDb,
	ProtocolSummary,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { approval, meeting } from "./schema.ts";

/** What the datasets need of the plugin's context. */
export type DatasetPorts = {
	protocol(protocolId: string): Promise<ProtocolSummary | undefined>;
	timeZone(): Promise<string>;
};

const MeetingData = v.object({
	/** The protocol that holds the meeting block. */
	sourceProtocolId: v.string(),
	typeId: v.string(),
	/** The planned protocol the block created. */
	plannedProtocolId: v.nullable(v.string()),
	/** `YYYY-MM-DD` or `YYYY-MM-DD HH:mm`. */
	date: v.string(),
	title: v.nullable(v.string()),
	location: v.nullable(v.string()),
	url: v.nullable(v.string()),
});

const ApprovalData = v.object({
	/** Null while only a linked motion may still approve the minutes. */
	kind: v.nullable(v.string()),
	approvedOn: v.nullable(v.string()),
	approvingProtocolId: v.nullable(v.string()),
	reference: v.nullable(v.string()),
	motionId: v.nullable(v.string()),
	/** The SHA-256 of the public text the approval was given for. */
	textHash: v.nullable(v.string()),
	stale: v.boolean(),
});

/** The start of a day (`YYYY-MM-DD…`) in a zone. */
const startOf = (date: string, zone: string): Temporal.Instant =>
	Temporal.PlainDate.from(date.slice(0, 10)).toZonedDateTime(zone).toInstant();

/**
 * One page of the rows read with one more than the limit. The dates are wall-clock text, so the age is
 * compared here: a page may answer fewer references than asked for, with a cursor.
 */
function pageOf<Row>(
	rows: Row[],
	{ limit, olderThan }: DatasetQuery,
	idOf: (row: Row) => string,
	refs: DatasetRef[],
): DatasetPage {
	return {
		refs: refs.filter(
			(ref) =>
				olderThan === undefined ||
				Temporal.Instant.compare(ref.at, olderThan) < 0,
		),
		...(rows.length > limit ? { cursor: idOf(rows[limit - 1]!) } : {}),
	};
}

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	const meetingRef = (
		row: typeof meeting.$inferSelect,
		zone: string,
	): DatasetRef => ({
		id: row.id,
		at: startOf(row.date, zone),
		owners: {
			protocol: [
				row.sourceProtocolId,
				...(row.plannedProtocolId === null ? [] : [row.plannedProtocolId]),
			],
			meetingType: [row.typeId],
		},
	});
	datasets.register({
		name: "meetings",
		label: m.dataset_meetings,
		owners: ["protocol", "meetingType"],
		schemaVersion: 1,
		schema: MeetingData,
		async list(query, { db }) {
			const { cursor, limit, owner } = query;
			const rows = await db
				.select()
				.from(meeting)
				.where(
					and(
						cursor === undefined ? undefined : gt(meeting.id, cursor),
						owner?.kind === "meetingType"
							? eq(meeting.typeId, owner.id)
							: undefined,
						owner?.kind === "protocol"
							? or(
									eq(meeting.sourceProtocolId, owner.id),
									eq(meeting.plannedProtocolId, owner.id),
								)
							: undefined,
					),
				)
				.orderBy(asc(meeting.id))
				.limit(limit + 1);
			const zone = await ports.timeZone();
			return pageOf(
				rows,
				query,
				(row) => row.id,
				rows.slice(0, limit).map((row) => meetingRef(row, zone)),
			);
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(meeting)
				.where(inArray(meeting.id, [...ids]));
			const zone = await ports.timeZone();
			return rows.map((row) => {
				return {
					...meetingRef(row, zone),
					data: {
						sourceProtocolId: row.sourceProtocolId,
						typeId: row.typeId,
						plannedProtocolId: row.plannedProtocolId,
						date: row.date,
						title: row.title,
						location: row.location,
						url: row.url,
					},
				};
			});
		},
	});

	type ApprovalRow = typeof approval.$inferSelect;
	/** The rows with their references. One whose protocol was just deleted is left out: its row follows soon. */
	const approvalRefs = async (rows: ApprovalRow[]) => {
		const zone = await ports.timeZone();
		const found: { row: ApprovalRow; ref: DatasetRef }[] = [];
		for (const row of rows) {
			const summary = await ports.protocol(row.protocolId);
			if (summary === undefined) continue;
			found.push({
				row,
				ref: {
					id: row.protocolId,
					at: startOf(summary.date.toString(), zone),
					owners: { protocol: [row.protocolId] },
				},
			});
		}
		return found;
	};
	const approvalRows = (db: PluginDb) => db.select().from(approval);
	datasets.register({
		name: "approvals",
		label: m.dataset_approvals,
		owners: ["protocol"],
		schemaVersion: 1,
		schema: ApprovalData,
		async list(query, { db }) {
			const { cursor, limit, owner } = query;
			const rows = await approvalRows(db)
				.where(
					and(
						cursor === undefined ? undefined : gt(approval.protocolId, cursor),
						owner === undefined ? undefined : eq(approval.protocolId, owner.id),
					),
				)
				.orderBy(asc(approval.protocolId))
				.limit(limit + 1);
			return pageOf(
				rows,
				query,
				(row) => row.protocolId,
				(await approvalRefs(rows.slice(0, limit))).map(({ ref }) => ref),
			);
		},
		async export(ids, { db }) {
			const rows = await approvalRows(db).where(
				inArray(approval.protocolId, [...ids]),
			);
			return (await approvalRefs(rows)).map(({ row, ref }) => {
				return {
					...ref,
					data: {
						kind: row.kind,
						approvedOn: row.approvedOn,
						approvingProtocolId: row.approvingProtocolId,
						reference: row.reference,
						motionId: row.motionId,
						textHash: row.textHash,
						stale: row.stale,
					},
				};
			});
		},
	});
}
