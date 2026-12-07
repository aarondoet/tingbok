/*
 * Plugin HTTP routes (`ctx.routes`, SPEC §8.9), mounted by the host's catch-all route under
 * `/api/v1/plugins/<namespace>/<name>/…`. A route authenticates by its declaration: `public` (anyone),
 * `token` (a bearer token, verified by the API token subsystem; until it exists no token is accepted) or
 * a permission (the signed-in user must hold it). Its input is validated with its schema, and its handler
 * runs in one transaction on the plugin's connection.
 */
import type { HttpMethod, PluginId } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { actorOf, requirePermission } from "../server/permissions/request.ts";
import type { Actor } from "../server/permissions/types.ts";
import { actionActorOf, type PluginTransaction } from "./actions.ts";
import type {
	RegisteredRoute,
	Registrations,
} from "@tingbok/plugin-sdk/runtime/server";

export type RouteDeps = {
	registrations: Registrations;
	transact: PluginTransaction;
	/** Resolves a bearer token to its actor; undefined when the token is unknown, expired or revoked. */
	verifyToken(token: string): Promise<Actor | undefined>;
};

export type RouteRequest = {
	plugin: PluginId;
	method: HttpMethod;
	/** The path segments below the plugin's mount point. */
	segments: readonly string[];
	request: Request;
	url: URL;
	locals: App.Locals;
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
 * The actor a route admits: the permission's holder, the verified token's actor, or the visitor. Undefined
 * when a token route gets no valid token.
 */
async function actorOfRoute(
	route: RegisteredRoute["route"],
	request: Request,
	locals: App.Locals,
	deps: RouteDeps,
): Promise<Actor | undefined> {
	if (route.permission !== undefined) {
		return (await requirePermission(route.permission, undefined, locals)).actor;
	}
	if (route.auth === "token") {
		const token = bearerToken(request);
		return token === undefined ? undefined : deps.verifyToken(token);
	}
	return actorOf(locals);
}

/**
 * Handles a plugin route. Returns undefined when no active route of the plugin matches (the caller
 * answers 404), a response otherwise.
 */
export async function handleRoute(
	{ plugin, method, segments, request, url, locals }: RouteRequest,
	deps: RouteDeps,
): Promise<Response | undefined> {
	const match = deps.registrations.match(plugin, method, segments);
	if (!match) return undefined;
	const { route } = match.route;

	const actor = await actorOfRoute(route, request, locals, deps);
	if (actor === undefined)
		return json(
			401,
			{ code: "unauthenticated" },
			{ "www-authenticate": 'Bearer realm="api"' },
		);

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

	const output = await deps.transact(plugin, async (tx) =>
		route.handler(input, { db: tx, actor: actionActorOf(actor) }),
	);
	if (output === undefined) return new Response(null, { status: 204 });
	return json(200, route.output ? v.parse(route.output, output) : output);
}
