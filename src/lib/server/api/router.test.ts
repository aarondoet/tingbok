import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import type { Actor } from "../permissions/types.ts";
import type { Policy } from "../permissions/policy.ts";
import {
	ANONYMOUS_REQUESTS_PER_MINUTE,
	handleApi,
	matchTemplate,
	type ApiCall,
	type ApiEnv,
} from "./router.ts";
import type { ApiOperation } from "./operations.ts";

const USER: Actor = { kind: "user", id: "u1", groups: new Set(["member"]) };
const ANON: Actor = { kind: "anonymous" };
const TOKEN: Actor = {
	kind: "token",
	id: "k1",
	scopes: new Set(["core:protocol.read"]) as never,
};
const ALLOWED = {
	allowed: true,
	count: 1,
	limit: 60,
	remaining: 59,
	resetAt: null as never,
	retryAfterSeconds: 30,
};

const op = (overrides: Partial<ApiOperation> = {}): ApiOperation => ({
	method: "GET",
	path: "/things/{id}",
	tag: "things",
	summary: "A thing",
	permission: "core:protocol.read",
	params: v.object({ id: v.pipe(v.string(), v.regex(/^\d+$/)) }),
	query: v.object({ q: v.optional(v.string()) }),
	response: v.object({ id: v.string(), q: v.nullable(v.string()) }),
	run: async (input) => ({ id: input.params.id, q: input.query.q ?? null }),
	...overrides,
});

function env(
	overrides: Partial<ApiEnv> = {},
	operations: ApiOperation[] = [op()],
): ApiEnv {
	return {
		operations,
		deps: {} as never,
		loadPolicy: async () => ({}) as Policy,
		verifyKey: vi.fn(async () => ({ kind: "refused" as const })),
		limit: vi.fn(async () => ALLOWED),
		document: () => ({ openapi: "3.1.0" }),
		directory: async () => [],
		items: async () => ({ earlierOccurrences: [], knownNamespaces: [] }),
		writes: {
			appendToItem: async () => ({ anchor: "unused" }),
			publish: async () => {},
		},
		...overrides,
	};
}

function call(path: string, overrides: Partial<ApiCall> = {}): ApiCall {
	const url = new URL(`http://tingbok.test${path}`);
	const headers = new Headers(overrides.request?.headers);
	return {
		method: "GET",
		url,
		request: new Request(url, { headers, method: overrides.method ?? "GET" }),
		actor: USER,
		ip: "203.0.113.7",
		locale: "en",
		auditRequest: { ip: "203.0.113.7" },
		...overrides,
	};
}

describe("matching a path template", () => {
	it("returns the named parameters, decoded", () => {
		expect(
			matchTemplate("/protocols/{id}/markdown", "/protocols/a%20b/markdown"),
		).toEqual({ id: "a b" });
		expect(matchTemplate("/a.b/{x}", "/a.b/1")).toEqual({ x: "1" });
		expect(matchTemplate("/plain", "/plain")).toEqual({});
	});

	it("does not match another path", () => {
		expect(matchTemplate("/things/{id}", "/things")).toBeUndefined();
		expect(matchTemplate("/things/{id}", "/thingsX/1")).toBeUndefined();
		expect(matchTemplate("/a+b/{id}", "/aab/1")).toBeUndefined();
	});
});

describe("the caller", () => {
	it("is the API key when a bearer token is given and accepted", async () => {
		const seen: Actor[] = [];
		const operation = op({
			run: async (_input, ctx) => {
				seen.push(ctx.actor);
				return { id: "1", q: null };
			},
		});
		const verifyKey = vi.fn(async () => ({
			kind: "accepted" as const,
			actor: TOKEN,
		}));
		const response = await handleApi(
			call("/api/v1/things/1", {
				request: new Request("http://t/api/v1/things/1", {
					headers: { authorization: "Bearer tbk_abc" },
				}),
			} as never),
			env({ verifyKey }, [operation]),
		);
		expect(response.status).toBe(200);
		expect(verifyKey).toHaveBeenCalledWith("tbk_abc", { ip: "203.0.113.7" });
		expect(seen).toEqual([TOKEN]);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});

	it("answers 401 for a refused key, and 429 with Retry-After for a limited one", async () => {
		const bearer = { authorization: "Bearer tbk_x" };
		const refused = await handleApi(
			call("/api/v1/things/1", {
				request: new Request("http://t/api/v1/things/1", { headers: bearer }),
			} as never),
			env(),
		);
		expect(refused.status).toBe(401);
		expect(refused.headers.get("www-authenticate")).toBe('Bearer realm="api"');
		expect(await refused.json()).toEqual({ code: "unauthenticated" });

		const limited = await handleApi(
			call("/api/v1/things/1", {
				request: new Request("http://t/api/v1/things/1", { headers: bearer }),
			} as never),
			env({
				verifyKey: async () => ({ kind: "limited", retryAfterSeconds: 12 }),
			}),
		);
		expect(limited.status).toBe(429);
		expect(limited.headers.get("retry-after")).toBe("12");
	});

	it("spends the anonymous budget per address, and does not spend it for signed-in callers", async () => {
		const limit = vi.fn(async () => ALLOWED);
		const missing = op({ run: async () => undefined });
		const anonymous = await handleApi(
			call("/api/v1/things/1", { actor: ANON }),
			env({ limit }, [missing]),
		);
		expect(anonymous.status).toBe(401);
		expect(limit).toHaveBeenCalledWith({
			key: "api-ip:203.0.113.7",
			limit: ANONYMOUS_REQUESTS_PER_MINUTE,
			windowSeconds: 60,
		});
		expect(anonymous.headers.get("cache-control")).toBeNull();

		const signedIn = await handleApi(
			call("/api/v1/things/1"),
			env({ limit }, [missing]),
		);
		expect(signedIn.status).toBe(404);
		expect(limit).toHaveBeenCalledTimes(1);
	});

	it("answers 429 to an anonymous visitor over the budget", async () => {
		const response = await handleApi(
			call("/api/v1/things/1", { actor: ANON }),
			env({
				limit: async () => ({
					...ALLOWED,
					allowed: false,
					retryAfterSeconds: 9,
				}),
			}),
		);
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("9");
	});
});

describe("paths and methods", () => {
	it("serves the document at /api/v1/openapi.json", async () => {
		const response = await handleApi(
			call("/api/v1/openapi.json", { actor: ANON }),
			env(),
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ openapi: "3.1.0" });
	});

	it("answers 404 outside the API and for an unknown path", async () => {
		expect((await handleApi(call("/healthz"), env())).status).toBe(404);
		expect((await handleApi(call("/api/v1/nothing"), env())).status).toBe(404);
	});

	it("answers 405 with the allowed methods for a known path with another method", async () => {
		const response = await handleApi(
			call("/api/v1/things/1", { method: "POST" }),
			env(),
		);
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET");
	});
});

describe("input", () => {
	it("answers 400 for a path parameter or a query value that does not validate", async () => {
		const bad = await handleApi(call("/api/v1/things/abc"), env());
		expect(bad.status).toBe(400);
		expect(await bad.json()).toEqual({ code: "invalid-input" });
		const query = await handleApi(
			call("/api/v1/things/1?q=1&q=2"),
			env({}, [op({ query: v.object({ q: v.string() }) })]),
		);
		expect(query.status).toBe(200);
		const missing = await handleApi(
			call("/api/v1/things/1"),
			env({}, [op({ query: v.object({ q: v.string() }) })]),
		);
		expect(missing.status).toBe(400);
	});
});

describe("running an operation", () => {
	it("answers the validated body as JSON", async () => {
		const response = await handleApi(call("/api/v1/things/9?q=hi"), env());
		expect(response.headers.get("content-type")).toContain("application/json");
		expect(await response.json()).toEqual({ id: "9", q: "hi" });
	});

	it("answers Markdown for a text operation", async () => {
		const text = op({
			path: "/text/{id}",
			text: true,
			response: undefined,
			run: async () => "# Hi",
		});
		const response = await handleApi(call("/api/v1/text/1"), env({}, [text]));
		expect(response.headers.get("content-type")).toBe(
			"text/markdown; charset=utf-8",
		);
		expect(await response.text()).toBe("# Hi");
	});

	it("answers 404 for a missing resource to a signed-in caller, and 401 to a visitor", async () => {
		const missing = op({ run: async () => undefined });
		expect(
			(await handleApi(call("/api/v1/things/1"), env({}, [missing]))).status,
		).toBe(404);
		const visitor = await handleApi(
			call("/api/v1/things/1", { actor: ANON }),
			env({}, [missing]),
		);
		expect(visitor.status).toBe(401);
	});

	it("passes a typed error of the operation on, and turns a visitor's 403 into 401", async () => {
		const denied = op({
			run: async () => {
				error(403, { code: "forbidden", message: "No access" });
			},
		});
		const signedIn = await handleApi(
			call("/api/v1/things/1"),
			env({}, [denied]),
		);
		expect(signedIn.status).toBe(403);
		expect(await signedIn.json()).toEqual({
			code: "forbidden",
			message: "No access",
		});

		const visitor = await handleApi(
			call("/api/v1/things/1", { actor: ANON }),
			env({}, [denied]),
		);
		expect(visitor.status).toBe(401);
		expect(await visitor.json()).toEqual({
			code: "unauthenticated",
			message: "No access",
		});
	});

	it("names an error without a code by a generic code", async () => {
		const failing = op({
			run: async () => {
				error(409, "conflict");
			},
		});
		const response = await handleApi(
			call("/api/v1/things/1"),
			env({}, [failing]),
		);
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			code: "error",
			message: "conflict",
		});
	});

	it("lets an unexpected error reach the server", async () => {
		const broken = op({
			run: async () => {
				throw new Error("boom");
			},
		});
		await expect(
			handleApi(call("/api/v1/things/1"), env({}, [broken])),
		).rejects.toThrow("boom");
	});

	it("fails when an answer does not match its schema (a server bug, not the caller's)", async () => {
		const wrong = op({ run: async () => ({ id: 1 }) });
		await expect(
			handleApi(call("/api/v1/things/1"), env({}, [wrong])),
		).rejects.toThrow();
	});
});

describe("writes", () => {
	const write = (
		actor: Actor,
		body: unknown,
		init: { raw?: string } = {},
	): ApiCall => {
		const url = new URL("http://tingbok.test/api/v1/things/1");
		return {
			method: "POST",
			url,
			request: new Request(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: init.raw ?? JSON.stringify(body),
			}),
			actor,
			ip: "203.0.113.7",
			locale: "en",
			auditRequest: { ip: "203.0.113.7" },
		};
	};
	const writeOp = (run = vi.fn(async () => ({ ok: true }))) =>
		op({
			method: "POST",
			body: v.object({ n: v.number() }),
			response: v.object({ ok: v.boolean() }),
			run: run as never,
		});

	it("needs an API key: a signed-in user, or a visitor, gets 401", async () => {
		const run = vi.fn(async () => ({ ok: true }));
		for (const actor of [USER, { kind: "anonymous" } as Actor]) {
			const response = await handleApi(
				write(actor, { n: 1 }),
				env({}, [writeOp(run)]),
			);
			expect(response.status).toBe(401);
			expect(response.headers.get("www-authenticate")).toContain("Bearer");
		}
		expect(run).not.toHaveBeenCalled();
	});

	it("passes the validated body and the key's actor to the operation", async () => {
		const run = vi.fn(async () => ({ ok: true }));
		const response = await handleApi(
			write(TOKEN, { n: 4 }),
			env({}, [writeOp(run)]),
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
		expect(run).toHaveBeenCalledWith(
			expect.objectContaining({ body: { n: 4 } }),
			expect.objectContaining({ actor: TOKEN }),
		);
	});

	it("answers 400 for a body that is not JSON or does not match its schema", async () => {
		const run = vi.fn(async () => ({ ok: true }));
		for (const raw of ["not json", JSON.stringify({ n: "four" })]) {
			const response = await handleApi(
				write(TOKEN, undefined, { raw }),
				env({}, [writeOp(run)]),
			);
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({ code: "invalid-input" });
		}
		expect(run).not.toHaveBeenCalled();
	});

	it("gives the operation the request's audit data and the writes of the instance", async () => {
		const writes = { appendToItem: vi.fn(), publish: vi.fn() };
		let seen: unknown;
		const operation = writeOp(vi.fn(async () => ({ ok: true })) as never);
		operation.run = async (_input, ctx) => {
			seen = { auditRequest: ctx.auditRequest, writes: ctx.writes };
			return { ok: true };
		};
		await handleApi(write(TOKEN, { n: 1 }), env({ writes }, [operation]));
		expect(seen).toEqual({
			auditRequest: { ip: "203.0.113.7" },
			writes,
		});
	});
});
