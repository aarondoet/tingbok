/*
 * The plugin's dataset (`ctx.datasets`): `signatures`, one record for each publication of a protocol that somebody
 * signed. Its age counts from its last step. Deleting it deletes the signed copies as well; the published protocol and
 * its PDF stay.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	type Storage,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, lt, sql } from "drizzle-orm";
import * as v from "valibot";
import { removeCopies } from "./copies.ts";
import { m } from "./i18n.gen.js";
import { type Request, request, type Signature, signature } from "./schema.ts";
import { LEVELS } from "./types.ts";

const SignaturesData = v.object({
	protocolId: v.string(),
	typeId: v.string(),
	typeName: v.string(),
	date: v.string(),
	publishedAt: v.string(),
	publicHash: v.string(),
	internalHash: v.nullable(v.string()),
	level: v.picklist(LEVELS),
	/** When the publication ended that was signed. */
	voidedAt: v.nullable(v.string()),
	signatures: v.array(
		v.object({
			personId: v.string(),
			role: v.string(),
			name: v.nullable(v.string()),
			at: v.string(),
		}),
	),
});

type Row = { row: Request; signed: Signature[] };

/** When something happened to a record last: it became void, was signed by everybody, or was made. */
// raw-sql: coalesce has no builder
const lastStep = sql<string>`coalesce(${request.voidedAt}, ${request.signedAt}, ${request.createdAt})`;

async function withSignatures(db: PluginDb, rows: Request[]): Promise<Row[]> {
	const signed = await db
		.select()
		.from(signature)
		.where(
			inArray(
				signature.requestId,
				rows.map(({ id }) => id),
			),
		)
		.orderBy(asc(signature.at), asc(signature.id));
	return rows.map((row) => ({
		row,
		signed: signed.filter(({ requestId }) => requestId === row.id),
	}));
}

const refOf = ({ row, signed }: Row): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.voidedAt ?? row.signedAt ?? row.createdAt),
	owners: {
		person: [...new Set(signed.map(({ currentId }) => currentId))],
		protocol: [row.protocolId],
		meetingType: [row.typeId],
	},
});

export function registerDatasets(datasets: Datasets, storage: Storage): void {
	datasets.register({
		name: "signatures",
		label: m.dataset_signatures,
		owners: ["person", "protocol", "meetingType"],
		schemaVersion: 1,
		schema: SignaturesData,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const signedBy = (personId?: string) =>
				exists(
					db
						.select({ id: signature.id })
						.from(signature)
						.where(
							and(
								eq(signature.requestId, request.id),
								personId === undefined
									? undefined
									: eq(signature.currentId, personId),
							),
						),
				);
			const rows = await db
				.select()
				.from(request)
				.where(
					and(
						signedBy(owner?.kind === "person" ? owner.id : undefined),
						cursor === undefined ? undefined : gt(request.id, cursor),
						owner?.kind === "protocol"
							? eq(request.protocolId, owner.id)
							: undefined,
						owner?.kind === "meetingType"
							? eq(request.typeId, owner.id)
							: undefined,
						olderThan === undefined
							? undefined
							: lt(
									lastStep,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(request.id))
				.limit(limit + 1);
			return {
				refs: (await withSignatures(db, rows.slice(0, limit))).map(refOf),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(request)
				.where(inArray(request.id, [...ids]));
			return (await withSignatures(db, rows)).map((found) => {
				const { row, signed } = found;
				return {
					...refOf(found),
					createdAt: Temporal.Instant.from(row.createdAt),
					data: {
						protocolId: row.protocolId,
						typeId: row.typeId,
						typeName: row.typeName,
						date: row.date,
						publishedAt: row.publishedAt,
						publicHash: row.publicHash,
						internalHash: row.internalHash,
						level: row.level,
						voidedAt: row.voidedAt,
						signatures: signed.map(({ currentId, roleId, name, at }) => ({
							personId: currentId,
							role: row.roles.find(({ id }) => id === roleId)!.name,
							name,
							at,
						})),
					},
				};
			});
		},
		purge: {
			effect: "delete",
			async run(ids, { db, dryRun }) {
				const removed = await db
					.delete(request)
					.where(inArray(request.id, [...ids]))
					.returning({ id: request.id });
				// Last, when nothing else can fail.
				if (!dryRun) {
					for (const { id } of removed) await removeCopies(storage, id);
				}
				return removed.map(({ id }) => id);
			},
		},
		title: ({ data }) => `${data.typeName} ${data.date}`,
		// Everybody who may read the protocol sees who signed it, but the others are not part of a person's own data.
		async disclose({ data }, { subject }) {
			const signatures = data.signatures.filter(
				({ personId }) => subject.person?.includes(personId) === true,
			);
			return {
				data: { ...data, internalHash: null, signatures },
				others: data.signatures.length - signatures.length,
				internal: 0,
			};
		},
		summarize({ data }, options) {
			return summarySection(
				m.protocol_name(
					{ type: data.typeName, date: Temporal.PlainDate.from(data.date) },
					options,
				),
				data.signatures.flatMap(({ role, name, at }) => [
					[m.export_role({}, options), role] as const,
					[m.export_name({}, options), name] as const,
					[
						m.export_time({}, options),
						m.export_instant({ at: Temporal.Instant.from(at) }, options),
					] as const,
				]),
			);
		},
	});
}
