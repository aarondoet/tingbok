/*
 * The plugin's dataset (`ctx.datasets`): `jobs`, the print jobs, for the export of a person's data. A job belongs
 * to the user who asked for it; one the system queued belongs to nobody. It holds no document and no printer
 * address, stays out of the instance export and cannot be purged.
 */
import {
	type DatasetRef,
	type Datasets,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { printJob } from "./schema.ts";
import { PRINT_JOB_STATES, type PrintJobState } from "./states.ts";
import { isoOf } from "./service.ts";

const JobData = v.object({
	/** The name of the printed file, made of the protocol's address. */
	jobName: v.string(),
	printerName: v.string(),
	state: v.picklist(PRINT_JOB_STATES),
	/** Null for the test page. */
	protocolId: v.nullable(v.string()),
	version: v.nullable(v.string()),
	/** The print options, such as the copies. */
	options: v.unknown(),
});

const STATE_NAMES = {
	queued: m.state_queued,
	submitting: m.state_submitting,
	submitted: m.state_submitted,
	completed: m.state_completed,
	aborted: m.state_aborted,
	canceled: m.state_canceled,
	failed: m.state_failed,
	unknown: m.state_unknown,
} as const;

const refOf = (row: typeof printJob.$inferSelect): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.createdAt),
	owners: { user: row.requestedBy === null ? [] : [row.requestedBy] },
});

export function registerDatasets(datasets: Datasets): void {
	datasets.register({
		name: "jobs",
		label: m.jobs_title,
		owners: ["user"],
		schemaVersion: 1,
		schema: JobData,
		bulkExport: false,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(printJob)
				.where(
					and(
						cursor === undefined ? undefined : gt(printJob.id, cursor),
						owner === undefined
							? undefined
							: eq(printJob.requestedBy, owner.id),
						olderThan === undefined
							? undefined
							: lt(printJob.createdAt, isoOf(olderThan)),
					),
				)
				.orderBy(asc(printJob.id))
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
				.from(printJob)
				.where(inArray(printJob.id, [...ids]));
			return rows.map((row) => ({
				...refOf(row),
				updatedAt: Temporal.Instant.from(row.updatedAt),
				data: {
					jobName: row.jobName,
					printerName: row.printerName,
					// A check of the table keeps it in the list.
					state: row.state as PrintJobState,
					protocolId: row.protocolId,
					version: row.version,
					options: row.options,
				},
			}));
		},
		disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		summarize({ at, data }, options) {
			return summarySection(m.export_job({ at }, options), [
				[m.jobs_column_job({}, options), data.jobName],
				[m.jobs_column_printer({}, options), data.printerName],
				[
					m.jobs_column_status({}, options),
					STATE_NAMES[data.state]({}, options),
				],
			]);
		},
	});
}
