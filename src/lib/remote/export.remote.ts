/*
 * The data export's remote functions: the kinds of data it holds, the latest exports, and requesting one. All
 * need `core:instance.export`. The download is a route (`/admin/export/[id]/download`).
 */
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db } from "#lib/server/db/index.ts";
import { listExports, requestExport } from "#lib/server/export/exports.ts";
import { exportDeps, instanceDatasets } from "#lib/server/export/index.ts";
import { jobs } from "#lib/server/jobs/index.ts";
import { remoteForm, remoteQuery } from "#lib/server/remote-functions.ts";
import { RequestExport } from "./export.schema.ts";

/** The kinds of data an export holds, by their names. */
export const exportContents = remoteQuery(
	{ permission: "core:instance.export" },
	() =>
		instanceDatasets.all().map(({ key, label }) => ({ key, label: label() })),
);

/** The latest exports, newest first. */
export const instanceExports = remoteQuery(
	{ permission: "core:instance.export" },
	() => listExports(db()),
);

/** Requests an export. `requested` is false when one is already waiting or running. */
export const requestInstanceExport = remoteForm(
	RequestExport,
	{ permission: "core:instance.export", write: true },
	async (_input, { event, tx }) => {
		const id = await requestExport(
			tx,
			{ enqueue: jobs().enqueue, clock: exportDeps().clock },
			{ userId: event.locals.user!.id, request: auditRequestOf(event) },
		);
		return { requested: id !== undefined };
	},
);
