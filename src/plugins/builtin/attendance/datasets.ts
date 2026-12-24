/*
 * The plugin's dataset (`ctx.datasets`): `attendance`, one record per attendee of a protocol, a projection of
 * the protocol texts. It stays out of the instance export, which holds the texts, and cannot be purged: it
 * follows its protocol. Its age counts from the protocol's date, and it belongs to the attendee and to everyone
 * the attendee held a proxy for.
 */
import {
	type DatasetRef,
	type Datasets,
	type ProtocolSummary,
	type ServerContext,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { attendance } from "./schema.ts";

/** What the dataset needs of the plugin's context. */
export type DatasetPorts = {
	protocol(protocolId: string): Promise<ProtocolSummary | undefined>;
	timeZone(): Promise<string>;
	access: Pick<ServerContext["access"], "canReadInternal">;
};

const AttendanceData = v.object({
	protocolId: v.string(),
	/** Null, with the name, in the export of a person the attendee only held a proxy for. */
	personId: v.nullable(v.string()),
	displayName: v.nullable(v.string()),
	from: v.nullable(v.string()),
	until: v.nullable(v.string()),
	role: v.nullable(v.string()),
	weight: v.nullable(v.number()),
	/** The people the attendee held a proxy for. */
	proxyFor: v.array(v.string()),
});

type Row = typeof attendance.$inferSelect;

/** A record's id: the protocol and the entry's place in its list. */
const idOf = (row: Pick<Row, "protocolId" | "position">) =>
	`${row.protocolId}/${row.position}`;

function placeOf(id: string): { protocolId: string; position: number } {
	const [, protocolId, position] = /^(.*)\/(\d{1,9})$/.exec(id) ?? [];
	return { protocolId: protocolId ?? "", position: Number(position ?? -1) };
}

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	/** The rows with their references. Those of a protocol that was just deleted are left out: they go soon. */
	async function withRefs(rows: Row[]) {
		const zone = await ports.timeZone();
		const summaries = new Map<string, ProtocolSummary | undefined>();
		const found: { row: Row; ref: DatasetRef }[] = [];
		for (const row of rows) {
			if (!summaries.has(row.protocolId)) {
				summaries.set(row.protocolId, await ports.protocol(row.protocolId));
			}
			const summary = summaries.get(row.protocolId);
			if (summary === undefined) continue;
			found.push({
				row,
				ref: {
					id: idOf(row),
					at: Temporal.PlainDate.from(summary.date.toString().slice(0, 10))
						.toZonedDateTime(zone)
						.toInstant(),
					owners: {
						protocol: [row.protocolId],
						meetingType: [summary.typeId],
						person: [...new Set([row.personId, ...(row.proxyFor ?? [])])],
					},
				},
			});
		}
		return found;
	}

	datasets.register({
		name: "attendance",
		label: m.dataset_attendance,
		owners: ["person", "protocol", "meetingType"],
		schemaVersion: 1,
		schema: AttendanceData,
		bulkExport: false,
		// An entry says of a person that they came, or that someone voted for them; when they came and went, their
		// role and their weight are shown to readers of the internal version only.
		async disclose({ data }, { actor, subject }) {
			const isOwn = (id: string) => !!subject.person?.includes(id);
			const attended = data.personId !== null && isOwn(data.personId);
			const proxyFor = data.proxyFor.filter(isOwn);
			const details =
				data.from !== null ||
				data.until !== null ||
				data.role !== null ||
				data.weight !== null;
			const withheld =
				attended &&
				details &&
				!(await ports.access.canReadInternal(actor, data.protocolId));
			return {
				data: {
					...data,
					...(attended ? {} : { personId: null, displayName: null }),
					...(attended && !withheld
						? {}
						: { from: null, until: null, role: null, weight: null }),
					proxyFor,
				},
				others: Number(!attended) + data.proxyFor.length - proxyFor.length,
				internal: Number(withheld),
			};
		},
		summarize({ at, data }, options) {
			return summarySection(
				data.personId === null
					? m.export_represented({ at }, options)
					: m.export_attended({ at }, options),
				[
					[m.export_name({}, options), data.displayName],
					[m.export_role({}, options), data.role],
					[m.panel_arrived({}, options), data.from],
					[m.panel_left({}, options), data.until],
					[m.export_weight({}, options), data.weight],
					[m.export_protocol({}, options), data.protocolId],
				],
			);
		},
		// The date and the type belong to the protocol, so a page may answer fewer references than asked for, with a
		// cursor.
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const after = cursor === undefined ? undefined : placeOf(cursor);
			const rows = await db
				.select()
				.from(attendance)
				.where(
					and(
						after === undefined
							? undefined
							: or(
									gt(attendance.protocolId, after.protocolId),
									and(
										eq(attendance.protocolId, after.protocolId),
										gt(attendance.position, after.position),
									),
								),
						owner?.kind === "protocol"
							? eq(attendance.protocolId, owner.id)
							: undefined,
					),
				)
				.orderBy(asc(attendance.protocolId), asc(attendance.position))
				.limit(limit + 1);
			const refs = (await withRefs(rows.slice(0, limit))).map(({ ref }) => ref);
			return {
				refs: refs.filter(
					(ref) =>
						(owner === undefined ||
							ref.owners[owner.kind]!.includes(owner.id)) &&
						(olderThan === undefined ||
							Temporal.Instant.compare(ref.at, olderThan) < 0),
				),
				...(rows.length > limit ? { cursor: idOf(rows[limit - 1]!) } : {}),
			};
		},
		async export(ids, { db }) {
			const asked = new Set(ids);
			const rows = await db
				.select()
				.from(attendance)
				.where(
					inArray(
						attendance.protocolId,
						ids.map((id) => placeOf(id).protocolId),
					),
				);
			return (await withRefs(rows.filter((row) => asked.has(idOf(row))))).map(
				({ row, ref }) => ({
					...ref,
					data: {
						protocolId: row.protocolId,
						personId: row.personId,
						displayName: row.displayName,
						from: row.fromTime,
						until: row.untilTime,
						role: row.role,
						weight: row.weight,
						proxyFor: row.proxyFor ?? [],
					},
				}),
			);
		},
	});
}
