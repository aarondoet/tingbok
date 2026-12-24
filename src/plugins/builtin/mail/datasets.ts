/*
 * The plugin's dataset (`ctx.datasets`): `deliveries`, the mail log, for the export of a person's data. It never
 * holds a mail's text or its files. It stays out of the instance export and cannot be purged: the log has an age
 * limit of its own. A delivery belongs to the person it went to and to the administrator who asked for it.
 */
import {
	type DatasetRef,
	type Datasets,
	type ServerContext,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { delivery, DELIVERY_KINDS, DELIVERY_STATES } from "./schema.ts";
import { isoOf } from "./service.ts";

/** What the dataset needs of the plugin's context. */
export type DatasetPorts = {
	access: Pick<ServerContext["access"], "canReadInternal">;
};

const DeliveryData = v.object({
	kind: v.picklist(DELIVERY_KINDS),
	state: v.picklist(DELIVERY_STATES),
	/** Null, with the subject, in the export of someone who only asked for the mail. */
	to: v.nullable(v.string()),
	/** Also null when the exporting user may not read what it is about. */
	subject: v.nullable(v.string()),
	locale: v.nullable(v.string()),
	/** The version of the protocol the mail carried. */
	access: v.nullable(v.string()),
	protocolId: v.nullable(v.string()),
	personId: v.nullable(v.string()),
	/** Null in a person export when it was someone else. */
	requestedBy: v.nullable(v.string()),
	sentAt: v.nullable(v.string()),
});
type DeliveryValues = v.InferOutput<typeof DeliveryData>;

type Row = typeof delivery.$inferSelect;

const STATE_NAMES = {
	queued: m.state_queued,
	sending: m.state_sending,
	sent: m.state_sent,
	failed: m.state_failed,
	omitted: m.state_omitted,
	"dry-run": m.state_dry_run,
} as const;

const refOf = (row: Row): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.createdAt),
	owners: {
		person: row.personId === null ? [] : [row.personId],
		user: row.requestedBy === null ? [] : [row.requestedBy],
	},
});

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	datasets.register({
		name: "deliveries",
		label: m.dataset_deliveries,
		owners: ["person", "user"],
		schemaVersion: 1,
		schema: DeliveryData,
		bulkExport: false,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(delivery)
				.where(
					and(
						cursor === undefined ? undefined : gt(delivery.id, cursor),
						owner === undefined
							? undefined
							: eq(
									owner.kind === "person"
										? delivery.personId
										: delivery.requestedBy,
									owner.id,
								),
						olderThan === undefined
							? undefined
							: lt(delivery.createdAt, isoOf(olderThan)),
					),
				)
				.orderBy(asc(delivery.id))
				.limit(limit + 1);
			const refs = rows.slice(0, limit).map(refOf);
			return {
				refs,
				...(rows.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(delivery)
				.where(inArray(delivery.id, [...ids]));
			return rows.map((row) => ({
				...refOf(row),
				updatedAt: Temporal.Instant.from(row.updatedAt),
				data: {
					// Checks of the table keep both in their lists.
					kind: row.kind as DeliveryValues["kind"],
					state: row.state as DeliveryValues["state"],
					to: row.toAddress,
					subject: row.subject,
					locale: row.locale,
					access: row.access,
					protocolId: row.protocolId,
					personId: row.personId,
					requestedBy: row.requestedBy,
					sentAt: row.sentAt,
				},
			}));
		},
		async disclose({ data }, { actor, subject }) {
			const received =
				data.personId !== null && !!subject.person?.includes(data.personId);
			const byAnother =
				data.requestedBy !== null && !subject.user?.includes(data.requestedBy);
			// Only a mail that carried the public version, or no protocol, has a subject anyone may read.
			const withheld =
				received &&
				data.protocolId !== null &&
				data.access !== "public" &&
				!(await ports.access.canReadInternal(actor, data.protocolId));
			return {
				data: {
					...data,
					...(received ? {} : { to: null, personId: null }),
					...(received && !withheld ? {} : { subject: null }),
					...(byAnother ? { requestedBy: null } : {}),
				},
				others: Number(!received) + Number(byAnother),
				internal: Number(withheld),
			};
		},
		summarize({ at, data }, options) {
			return summarySection(
				data.to === null
					? m.export_requested({ at }, options)
					: m.export_mail({ at }, options),
				[
					[m.log_column_to({}, options), data.to],
					[m.log_column_subject({}, options), data.subject],
					[
						m.log_column_state({}, options),
						STATE_NAMES[data.state]({}, options),
					],
				],
			);
		},
	});
}
