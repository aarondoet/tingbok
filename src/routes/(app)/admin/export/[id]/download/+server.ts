import * as v from "valibot";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { raise } from "#lib/server/errors.ts";
import { downloadExport } from "#lib/server/export/exports.ts";
import { exportDeps } from "#lib/server/export/index.ts";
import { zipHeaders } from "#lib/server/export/respond.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { RequestHandler } from "./$types";

const Id = v.pipe(v.string(), v.uuid());

/**
 * Downloads an instance export, once (ADR 0073). A POST, so that neither a link on another site nor a
 * prefetch can use it up; a plain form post, so it works without JavaScript.
 */
export const POST: RequestHandler = async (event) => {
	await requirePermission("core:instance.export", undefined, event.locals);
	if (!v.is(Id, event.params.id)) raise("export-not-found");
	const file = await downloadExport(exportDeps(), {
		exportId: event.params.id,
		// The permission is for admins, who are signed in.
		userId: event.locals.user!.id,
		request: auditRequestOf(event),
	});
	const day = file.finishedAt.toString().slice(0, 10);
	return new Response(file.body, {
		headers: zipHeaders(`tingbok-export-${day}.zip`, file.size),
	});
};
