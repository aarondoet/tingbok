/*
 * Plugin HTTP routes (`ctx.routes`), mounted by the host's catch-all route under
 * `/api/v1/plugins/<namespace>/<name>/…`. A route authenticates by its declaration: `public` (anyone),
 * `token` (a bearer token, verified by the API token subsystem; until it exists no token is accepted) or
 * a permission (the signed-in user must hold it). Its input is validated with its schema, and its handler
 * runs in one transaction on the plugin's connection.
 */
import {
	AccessDenied,
	type HttpMethod,
	type PluginId,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { KeyCheck } from "../server/api-keys/service.ts";
import { actorOf, requirePermission } from "../server/permissions/request.ts";
import type { Actor } from "../server/permissions/types.ts";
import { acting } from "./acting.ts";
import { actionActorOf, type PluginTransaction } from "./actions.ts";
import type {
	RegisteredRoute,
	Registrations,
} from "@tingbok/plugin-sdk/runtime/server";

export type RouteDeps = {
	registrations: Registrations;
	transact: PluginTransaction;
	/** Checks a bearer token: accepted with its actor, refused (unknown, expired or revoked), or limited. */
	verifyToken(token: string): Promise<KeyCheck>;
};

export type RouteRequest = {
	plugin: PluginId;
	method: HttpMethod;
	/** The path segments below the plugin's mount point. */
	segments: readonly string[];
	request: Request;
	url: URL;
	locals: App.Locals;
	/** The address the request came from, passed on to the handler (`RouteContext.clientAddress`). */
	clientAddress?: string;
};

function json(status: number, body: unknown, headers?: HeadersInit): Response {
	return Response.json(body, { status, headers });
}

/** The bearer token of the request, or undefined. */
function bearerToken(request: Request): string | undefined {
	return /^bearer +(\S+)$/i.exec(
		request.headers.get("authorization") ?? "",
	)?.[1];
}

/** The request's input: the query string for GET, the JSON body otherwise (undefined when empty). */
async function inputOf(
	request: Request,
	url: URL,
	method: HttpMethod,
): Promise<unknown> {
	if (method === "GET") return Object.fromEntries(url.searchParams);
	const text = await request.text();
	if (text === "") return undefined;
	return JSON.parse(text);
}

/**
 * Who a route admits: an actor, or a token over its budget (`retryAfterSeconds`). Undefined when a token
 * route gets no valid token.
 */
type Caller = { actor: Actor } | { retryAfterSeconds: number };

/**
 * The caller of a route: the permission's holder, the verified token's actor, or the visitor.
 */
async function callerOf(
	route: RegisteredRoute["route"],
	request: Request,
	locals: App.Locals,
	deps: RouteDeps,
): Promise<Caller | undefined> {
	if (route.permission !== undefined) {
		const { actor } = await requirePermission(
			route.permission,
			undefined,
			locals,
		);
		return { actor };
	}
	if (route.auth === "token") {
		const token = bearerToken(request);
		if (token === undefined) return undefined;
		const check = await deps.verifyToken(token);
		if (check.kind === "accepted") return { actor: check.actor };
		if (check.kind === "limited")
			return { retryAfterSeconds: check.retryAfterSeconds };
		return undefined;
	}
	return { actor: actorOf(locals) };
}

/**
 * Handles a plugin route. Returns undefined when no active route of the plugin matches (the caller
 * answers 404), a response otherwise.
 */
export async function handleRoute(
	{
		plugin,
		method,
		segments,
		request,
		url,
		locals,
		clientAddress,
	}: RouteRequest,
	deps: RouteDeps,
): Promise<Response | undefined> {
	const match = deps.registrations.match(plugin, method, segments);
	if (!match) return undefined;
	const { route } = match.route;

	const caller = await callerOf(route, request, locals, deps);
	if (caller === undefined)
		return json(
			401,
			{ code: "unauthenticated" },
			{ "www-authenticate": 'Bearer realm="api"' },
		);
	if ("retryAfterSeconds" in caller)
		return json(
			429,
			{ code: "rate-limited" },
			{ "retry-after": String(caller.retryAfterSeconds) },
		);
	const { actor } = caller;

	let raw: unknown;
	try {
		raw = await inputOf(request, url, method);
	} catch {
		return json(400, { code: "invalid-input" });
	}
	let input = raw;
	if (route.input) {
		const checked = v.safeParse(route.input, raw);
		if (!checked.success) return json(400, { code: "invalid-input" });
		input = checked.output;
	}

	let output: unknown;
	try {
		output = await acting.run(actor, () =>
			deps.transact(plugin, async (tx) =>
				route.handler(input, {
					db: tx,
					actor: actionActorOf(actor),
					params: match.params,
					headers: request.headers,
					clientAddress,
				}),
			),
		);
	} catch (caught) {
		if (!(caught instanceof AccessDenied)) throw caught;
		return actor.kind === "anonymous"
			? json(401, { code: "unauthenticated" })
			: json(403, { code: "forbidden" });
	}
	// A handler that built its own response (a text file, a 304) is answered as it is.
	if (output instanceof Response) return output;
	if (output === undefined) return new Response(null, { status: 204 });
	return json(200, route.output ? v.parse(route.output, output) : output);
}
