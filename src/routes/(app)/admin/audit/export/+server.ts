import { redirect } from "@sveltejs/kit";
import { auditCsvStream } from "#lib/server/audit/csv.ts";
import { auditFilterOf, parseAuditQuery } from "#lib/server/audit/query.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { RequestHandler } from "./$types";

/**
 * The entries matching the viewer's filter as CSV (`core:audit.read`), a plain download. Exporting
 * is a read and is not audited.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:audit.read", undefined, locals);
	const query = parseAuditQuery(url.searchParams);
	const zone = await getTimezone();
	const today = Temporal.Now.plainDateISO(zone).toString();
	return new Response(auditCsvStream(db(), auditFilterOf(query), zone), {
		headers: {
			"content-type": "text/csv; charset=utf-8",
			"content-disposition": `attachment; filename="audit-log-${today}.csv"`,
			"cache-control": "no-store",
		},
	});
};
