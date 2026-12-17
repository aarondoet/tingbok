import { error } from "@sveltejs/kit";
import { handleRoute } from "#lib/plugin-runtime/routes.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { clientAddressOf } from "#lib/server/client-address.ts";
import {
	registrations,
	verifyApiToken,
	runInPluginTransaction,
} from "#lib/plugin-runtime/instance.ts";
import { isPluginId, type HttpMethod } from "@tingbok/plugin-sdk";
import type { RequestEvent, RequestHandler } from "./$types";

/**
 * The plugin routes: `/api/v1/plugins/<namespace>/<name>/<path>`. The plugin id is the first two segments;
 * the handler of the active route that matches the rest answers. Unknown or inactive routes are 404.
 */
async function route(event: RequestEvent, method: HttpMethod) {
	const [namespace, name, ...segments] = event.params.path.split("/");
	const plugin = `${namespace}:${name}`;
	if (!namespace || !name || !isPluginId(plugin)) error(404, "Not found");
	const response = await handleRoute(
		{
			plugin,
			method,
			segments,
			request: event.request,
			url: event.url,
			locals: event.locals,
			clientAddress: clientAddressOf(event.getClientAddress),
		},
		{
			registrations,
			transact: runInPluginTransaction,
			verifyToken: (token) => verifyApiToken(token, auditRequestOf(event)),
		},
	);
	if (!response) error(404, "Not found");
	return response;
}

export const GET: RequestHandler = (event) => route(event, "GET");
export const POST: RequestHandler = (event) => route(event, "POST");
export const PUT: RequestHandler = (event) => route(event, "PUT");
export const PATCH: RequestHandler = (event) => route(event, "PATCH");
export const DELETE: RequestHandler = (event) => route(event, "DELETE");
