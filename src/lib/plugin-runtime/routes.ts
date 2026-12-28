/*
 * Plugin HTTP routes (`ctx.routes`), mounted by the host's catch-all route under
 * `/api/v1/plugins/<namespace>/<name>/…`. A route authenticates by its declaration: `public` (anyone),
 * `token` (a bearer token, verified by the API token subsystem; until it exists no token is accepted) or
 * a permission (the signed-in user must hold it, for the protocol or the meeting type the route names). Its JSON
 * input is validated with its schema; a raw or form body is read up to the route's limit. Its handler runs in one
 * transaction on the plugin's connection.
 */
import {
	AccessDenied,
	type HttpMethod,
	isPluginId,
	type PluginId,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { KeyCheck } from "../server/api-keys/service.ts";
import { raise } from "../server/errors.ts";
import { mayBeForged } from "../server/http/origin.ts";
import { actorOf, requirePermission } from "../server/permissions/request.ts";
import type {
	Actor,
	ProtocolRef,
	Resource,
	TypeRef,
} from "../server/permissions/types.ts";
import { acting } from "./acting.ts";
import { actionActorOf, type PluginTransaction } from "./actions.ts";
import type {
	RegisteredRoute,
	Registrations,
	RouteMatch,
} from "@tingbok/plugin-sdk/runtime/server";

export type RouteDeps = {
	registrations: Registrations;
	transact: PluginTransaction;
	/** Checks a bearer token: accepted with its actor, refused (unknown, expired or revoked), or limited. */
	verifyToken(token: string): Promise<KeyCheck>;
	/** The protocol a route's resource names; `undefined` when it does not exist. */
	protocolRef(protocolId: string): Promise<ProtocolRef | undefined>;
	/** The meeting type a route's resource names; `undefined` when it does not exist. */
	meetingTypeRef(typeId: string): Promise<TypeRef | undefined>;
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

/** The plugin and the segments below its mount point, from the path below `/api/v1/plugins/`. */
export function pluginPath(
	path: string,
): { plugin: PluginId; segments: string[] } | undefined {
	const [namespace, name, ...segments] = path.split("/");
	const plugin = `${namespace}:${name}`;
	return namespace && name && isPluginId(plugin)
		? { plugin, segments }
		: undefined;
}

/** Whether a route asks for no sign-in, so that it may take a post without an `Origin` (`originCheck`). */
export function takesWithoutOrigin(
	registrations: Pick<Registrations, "match">,
	path: string,
	method: string,
): boolean {
	const target = pluginPath(path);
	const match =
		target &&
		registrations.match(target.plugin, method as HttpMethod, target.segments);
	return match !== undefined && match.route.route.auth !== undefined;
}

/** A body above the route's limit, or above the one of the server (`BODY_SIZE_LIMIT`). */
class BodyTooLarge extends Error {}

/** The body, read up to `maxBytes`: a larger one is not read to its end. */
async function bytesWithin(
	request: Request,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
		throw new BodyTooLarge();
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	// Leaving the loop early cancels the rest of the body.
	for await (const chunk of request.body ?? []) {
		size += chunk.byteLength;
		if (size > maxBytes) throw new BodyTooLarge();
		chunks.push(chunk);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/**
 * The request's input: the query string for GET, else the body as the route takes it. JSON is `undefined` when
 * the body is empty.
 */
async function inputOf(
	{ body = "json", maxBytes }: RegisteredRoute["route"],
	request: Request,
	url: URL,
	method: HttpMethod,
): Promise<unknown> {
	if (method === "GET") return Object.fromEntries(url.searchParams);
	if (body === "json") {
		const text = await request.text();
		return text === "" ? undefined : JSON.parse(text);
	}
	const bytes = await bytesWithin(request, maxBytes!);
	if (body === "raw") return bytes;
	// The parser of a request, over the bytes that were read within the limit.
	const type = request.headers.get("content-type") ?? "";
	return new Response(bytes, { headers: { "content-type": type } }).formData();
}

/** Whether reading a body failed because it is too large: for the route, or for the server. */
function isTooLarge(caught: unknown): boolean {
	return (
		caught instanceof BodyTooLarge ||
		(caught as { status?: unknown } | undefined)?.status === 413
	);
}

/**
 * Who a route admits: an actor, or a token over its budget (`retryAfterSeconds`). Undefined when a token
 * route gets no valid token.
 */
type Caller = { actor: Actor } | { retryAfterSeconds: number };

/** The resource a route's permission is checked against, when it names one. One that does not exist is refused. */
async function resourceOf(
	{ route: { route }, params }: RouteMatch,
	locals: App.Locals,
	deps: RouteDeps,
): Promise<Resource | undefined> {
	if (route.resource === undefined) return undefined;
	const named = route.resource(params);
	const resource = await ("protocolId" in named
		? deps.protocolRef(named.protocolId)
		: deps.meetingTypeRef(named.typeId));
	// Refused exactly as a denial, so the caller learns nothing about which of them exist.
	if (resource === undefined) {
		raise(locals.user ? "forbidden" : "unauthenticated");
	}
	return resource;
}

/**
 * The caller of a route: the permission's holder, the verified token's actor, or the visitor. A request that
 * another website may have made the browser send never counts as the signed-in user.
 */
async function callerOf(
	match: RouteMatch,
	request: Request,
	url: URL,
	locals: App.Locals,
	deps: RouteDeps,
): Promise<Caller | undefined> {
	const { route } = match.route;
	if (route.permission !== undefined) {
		const { actor } = await requirePermission(
			route.permission,
			await resourceOf(match, locals, deps),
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
	return {
		actor: mayBeForged(request, url.origin)
			? { kind: "anonymous" }
			: actorOf(locals),
	};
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

	const caller = await callerOf(match, request, url, locals, deps);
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
		raw = await inputOf(route, request, url, method);
	} catch (caught) {
		if (isTooLarge(caught)) return json(413, { code: "body-too-large" });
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
					query: url.searchParams,
					headers: request.headers,
					clientAddress,
					locale: locals.i18n.locale,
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
