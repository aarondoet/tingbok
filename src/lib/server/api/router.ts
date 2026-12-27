/*
 * The REST API's router for the core operations under `/api/v1`. It resolves the caller (an API key
 * from `Authorization: Bearer`, else the request's own actor), spends the anonymous visitors' budget per
 * address through the shared limiter, matches the path, validates the path and query, runs the operation
 * and writes the answer. Plugin routes are dispatched by their own route file.
 */
import type { LintItems } from "../../plugin-runtime/occurrences.ts";
import { isHttpError } from "@sveltejs/kit";
import type { DirectoryEntry } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { GenericSchema } from "valibot";
import type { AuditRequest } from "../audit/log.ts";
import type { KeyCheck } from "../api-keys/service.ts";
import type { ProtocolAccessDeps } from "../protocol-access/index.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import type { RateLimitDecision, RateLimitRule } from "../ratelimit/limiter.ts";
import { API_PREFIX } from "./openapi.ts";
import { Readable } from "node:stream";
import { EMBEDDABLE_IMAGE_TYPES } from "#lib/syntax/images.ts";
import { dispositionName } from "../attachments/headers.ts";
import type {
	ApiOperation,
	ApiWrites,
	Download,
	OperationContext,
} from "./operations.ts";

/** The requests an anonymous visitor may make per minute from one address, across instances. */
export const ANONYMOUS_REQUESTS_PER_MINUTE = 60;
const WINDOW_SECONDS = 60;

/** What the router needs from the instance: its operations, policy, budget and document. */
export type ApiEnv = {
	operations: readonly ApiOperation[];
	deps: ProtocolAccessDeps;
	loadPolicy: () => Promise<Policy>;
	/** Checks an API key's secret (accepted with its actor, refused, or over its budget). */
	verifyKey: (secret: string, request: AuditRequest) => Promise<KeyCheck>;
	/** Counts one request against a rule in the shared limiter. */
	limit: (rule: RateLimitRule) => Promise<RateLimitDecision>;
	/** The OpenAPI document, built for this request. */
	document: () => Record<string, unknown>;
	/** The people directory the lint checks mentions against; loaded only when an operation asks for it. */
	directory: () => Promise<readonly DirectoryEntry[] | undefined>;
	/** The IDs the plugins know, as the caller may see them; loaded only when an operation asks. */
	items: (protocolId: string, actor: Actor) => Promise<LintItems>;
	/** The writes of the API, each run through the module that owns it. */
	writes: ApiWrites;
};

/** One request as the router sees it. */
export type ApiCall = {
	method: string;
	url: URL;
	request: Request;
	/** The request's actor: the signed-in user, or an anonymous visitor (an API key overrides it). */
	actor: Actor;
	/** The address the request came from, for the anonymous budget and the audit trail. */
	ip: string;
	/** The language the request asks for; messages (diagnostics) are rendered in it. */
	locale: string;
	auditRequest: AuditRequest;
};

/** A typed error answer: the code and, when the server gave one, its localised message. */
function problem(
	status: number,
	code: string,
	headers: Record<string, string> = {},
	message?: string,
): Response {
	return Response.json(message === undefined ? { code } : { code, message }, {
		status,
		headers,
	});
}

/** The bearer token of the request, or undefined. */
function bearerToken(request: Request): string | undefined {
	return /^bearer +(\S+)$/i.exec(
		request.headers.get("authorization") ?? "",
	)?.[1];
}

/** Matches a path template (`/protocols/{id}`) against a path; the parameters, or undefined. */
export function matchTemplate(
	template: string,
	path: string,
): Record<string, string> | undefined {
	const names: string[] = [];
	const pattern = template.replace(/[.*+?^${}()|[\]\\/]/g, (char) =>
		char === "{" || char === "}" ? char : `\\${char}`,
	);
	const regex = new RegExp(
		`^${pattern.replace(/\{(\w+)\}/g, (_match, name: string) => {
			names.push(name);
			return "([^/]+)";
		})}$`,
	);
	const found = regex.exec(path);
	if (!found) return undefined;
	return Object.fromEntries(
		names.map((name, i) => [name, decodeURIComponent(found[i + 1]!)]),
	);
}

/** Answers one request of the core API. */
export async function handleApi(call: ApiCall, env: ApiEnv): Promise<Response> {
	let actor = call.actor;
	const secret = bearerToken(call.request);
	if (secret !== undefined) {
		const check = await env.verifyKey(secret, call.auditRequest);
		if (check.kind === "refused") {
			return problem(401, "unauthenticated", {
				"www-authenticate": 'Bearer realm="api"',
			});
		}
		if (check.kind === "limited") {
			return problem(429, "rate-limited", {
				"retry-after": String(check.retryAfterSeconds),
			});
		}
		actor = check.actor;
	} else if (actor.kind === "anonymous") {
		const decision = await env.limit({
			key: `api-ip:${call.ip}`,
			limit: ANONYMOUS_REQUESTS_PER_MINUTE,
			windowSeconds: WINDOW_SECONDS,
		});
		if (!decision.allowed) {
			return problem(429, "rate-limited", {
				"retry-after": String(decision.retryAfterSeconds),
			});
		}
	}

	const path = call.url.pathname.startsWith(`${API_PREFIX}/`)
		? call.url.pathname.slice(API_PREFIX.length)
		: undefined;
	if (path === undefined) return problem(404, "not-found");
	if (path === "/openapi.json" && call.method === "GET") {
		return Response.json(env.document(), { headers: cacheHeaders(actor) });
	}

	const candidates = env.operations.flatMap((op) => {
		const params = matchTemplate(op.path, path);
		return params === undefined ? [] : [{ op, params }];
	});
	if (candidates.length === 0) return problem(404, "not-found");
	const match = candidates.find(
		(candidate) => candidate.op.method === call.method,
	);
	if (match === undefined) {
		return problem(405, "method-not-allowed", {
			allow: candidates.map((c) => c.op.method).join(", "),
		});
	}
	// A write names its author: only an API key may write, never a session or a visitor (no CSRF path).
	if (match.op.method === "POST" && actor.kind !== "token") {
		return problem(401, "unauthenticated", {
			"www-authenticate": 'Bearer realm="api"',
		});
	}
	return runOperation(match.op, match.params, call, actor, env);
}

async function runOperation(
	op: ApiOperation,
	params: Record<string, string>,
	call: ApiCall,
	actor: Actor,
	env: ApiEnv,
): Promise<Response> {
	const parsedParams = v.safeParse(op.params, params);
	const parsedQuery = v.safeParse(
		op.query,
		Object.fromEntries(call.url.searchParams),
	);
	const parsedBody =
		op.body === undefined ? undefined : await parseBody(call.request, op.body);
	if (
		!parsedParams.success ||
		!parsedQuery.success ||
		(parsedBody !== undefined && !parsedBody.success)
	) {
		return problem(400, "invalid-input");
	}
	const ctx: OperationContext = {
		actor,
		policy: await env.loadPolicy(),
		deps: env.deps,
		locale: call.locale,
		directory: env.directory,
		items: env.items,
		writes: env.writes,
		auditRequest: call.auditRequest,
	};
	let body: unknown;
	try {
		body = await op.run(
			{
				params: parsedParams.output as Record<string, string>,
				query: parsedQuery.output as Record<string, unknown>,
				body: parsedBody?.output,
			},
			ctx,
		);
	} catch (caught) {
		if (!isHttpError(caught)) throw caught;
		const { code, message } = caught.body as {
			code?: string;
			message?: string;
		};
		// A visitor who may not read the resource is told to sign in, the same as a missing one.
		const status =
			caught.status === 403 && actor.kind === "anonymous" ? 401 : caught.status;
		return problem(
			status,
			status === 401 ? "unauthenticated" : (code ?? "error"),
			{},
			message,
		);
	}
	if (body === undefined) {
		return actor.kind === "anonymous"
			? problem(401, "unauthenticated")
			: problem(404, "not-found");
	}
	const headers = cacheHeaders(actor);
	if (op.download) return downloadResponse(body as Download);
	if (op.text) {
		return new Response(String(body), {
			headers: { ...headers, "content-type": "text/markdown; charset=utf-8" },
		});
	}
	return Response.json(v.parse(op.response!, body), { headers });
}

/**
 * A file's bytes with the headers the protocol's download route sends: its own type (never sniffed,
 * sandboxed), inline only for raster images, and never held by a shared cache.
 */
function downloadResponse(file: Download): Response {
	const inline = EMBEDDABLE_IMAGE_TYPES.includes(file.mime);
	return new Response(Readable.toWeb(file.stream) as ReadableStream, {
		headers: {
			"content-type": file.mime,
			...(file.size !== undefined && { "content-length": String(file.size) }),
			"content-disposition": `${inline ? "inline" : "attachment"}; ${dispositionName(file.name)}`,
			"x-content-type-options": "nosniff",
			"content-security-policy": "sandbox; default-src 'none'",
			"cross-origin-resource-policy": "same-origin",
			...(file.sha256 !== undefined && { etag: `"${file.sha256}"` }),
			"cache-control": "private, no-cache",
		},
	});
}

/**
 * The JSON body of a request, validated with the operation's schema. A body that is not JSON is
 * validated as `undefined`, which no object schema accepts.
 */
async function parseBody(
	request: Request,
	schema: GenericSchema,
): Promise<v.SafeParseResult<GenericSchema>> {
	const json: unknown = await request.json().catch(() => undefined);
	return v.safeParse(schema, json);
}

/** Responses to a signed-in caller or a key are never cached; anonymous ones may be. */
function cacheHeaders(actor: Actor): Record<string, string> {
	return actor.kind === "anonymous"
		? {}
		: { "cache-control": "private, no-store" };
}
