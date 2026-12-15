/**
 * The core REST API under `/api/v1` (the plugin routes have their own route file and win over this one).
 * Every method reaches the router, which answers unknown methods with 405. Protocol text leaves through the
 * operations only, which read it with `readProtocolText` (the caller's actor decides the version).
 */
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { handleApi } from "#lib/server/api/router.ts";
import { apiEnv } from "#lib/server/api/instance.ts";
import { actorOf } from "#lib/server/permissions/request.ts";
import type { RequestEvent, RequestHandler } from "./$types";

async function handle(event: RequestEvent) {
	return handleApi(
		{
			method: event.request.method,
			url: event.url,
			request: event.request,
			actor: actorOf(event.locals),
			ip: event.getClientAddress(),
			locale: event.locals.i18n.locale,
			auditRequest: auditRequestOf(event),
		},
		apiEnv(),
	);
}

export const GET: RequestHandler = handle;
export const POST: RequestHandler = handle;
export const PUT: RequestHandler = handle;
export const PATCH: RequestHandler = handle;
export const DELETE: RequestHandler = handle;
