import { AccessDenied, type PluginId } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import type { KeyCheck } from "../server/api-keys/service.ts";
import type { Actor } from "../server/permissions/types.ts";
import { createRegistrations } from "@tingbok/plugin-sdk/runtime/server";
import { acting } from "./acting.ts";
import { handleRoute, type RouteDeps } from "./routes.ts";

vi.mock("../server/permissions/request.ts", () => ({
	actorOf: (locals: { user?: { id: string; groups: Set<string> } }) =>
		locals.user
			? { kind: "user", id: locals.user.id, groups: locals.user.groups }
			: { kind: "anonymous" },
	requirePermission: vi.fn(
		async (
			permission: string,
			_resource: unknown,
			locals: { user?: unknown },
		) => {
			if (!locals.user) throw Object.assign(new Error("401"), { status: 401 });
			return {
				actor: { kind: "user", id: "u1", groups: new Set() },
				policy: {},
			};
		},
	),
}));

const TODOS = "builtin:todos" as PluginId;
const SIGNED_IN = {
	user: { id: "u1", groups: new Set<string>() },
} as unknown as App.Locals;
const ANON = {} as App.Locals;

function fixture(verified: KeyCheck = { kind: "refused" }) {
	const registrations = createRegistrations({
		isActive: (plugin) => plugin === TODOS,
		subscribeEvent: vi.fn(),
		asSystem: (fn) => fn(),
		enqueue: vi.fn(async () => null),
		cancelQueued: vi.fn(async () => 0),
	});
	const plugin = registrations.registrar(TODOS);
	const seen: { input?: unknown; actor?: unknown; acting?: unknown } = {};
	const handler = vi.fn(async (input: unknown, ctx: { actor: unknown }) => {
		seen.input = input;
		seen.actor = ctx.actor;
		seen.acting = acting.current();
		return { ok: true };
	});
	plugin.routes.add({
		method: "GET",
		path: "/public/:id",
		auth: "public",
		input: v.object({ q: v.optional(v.string()) }),
		handler,
	} as never);
	plugin.routes.add({
		method: "POST",
		path: "/write",
		auth: "public",
		input: v.object({ n: v.number() }),
		output: v.object({ ok: v.boolean() }),
		handler,
	} as never);
	plugin.routes.add({
		method: "DELETE",
		path: "/gone",
		auth: "public",
		handler: async () => undefined,
	} as never);
	plugin.routes.add({
		method: "GET",
		path: "/secret",
		permission: "builtin:todos.read",
		handler,
	} as never);
	plugin.routes.add({
		method: "GET",
		path: "/token",
		auth: "token",
		handler,
	} as never);
	const deps: RouteDeps = {
		registrations,
		transact: vi.fn(async (_plugin, fn) => fn("TX" as never)),
		verifyToken: vi.fn(async () => verified),
	};
	const call = (
		method: "GET" | "POST" | "DELETE",
		path: string,
		options: {
			body?: string;
			locals?: App.Locals;
			token?: string;
			headers?: Record<string, string>;
		} = {},
	) => {
		const url = new URL(`http://localhost/api/v1/plugins/builtin/todos${path}`);
		const headers: Record<string, string> = {
			...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
			...options.headers,
		};
		const request = new Request(url, {
			method,
			headers,
			body: method === "GET" || method === "DELETE" ? undefined : options.body,
		});
		return handleRoute(
			{
				plugin: TODOS,
				method,
				segments: path
					.split("/")
					.filter((part, i) => i > 0 || part !== "")
					.slice(0),
				request,
				url,
				locals: options.locals ?? ANON,
			},
			deps,
		);
	};
	return { call, deps, handler, seen };
}

describe("plugin routes", () => {
	it("answers nothing for a path no active route matches", async () => {
		const { call } = fixture();
		expect(await call("GET", "/nothing")).toBeUndefined();
		expect(await call("GET", "/public/1/extra")).toBeUndefined();
	});

	it("runs a public route with its query input and answers its JSON", async () => {
		const { call, handler, seen, deps } = fixture();
		const response = await call("GET", "/public/42?q=hello");
		expect(response!.status).toBe(200);
		expect(await response!.json()).toEqual({ ok: true });
		expect(seen.input).toEqual({ q: "hello" });
		expect(seen.actor).toEqual({ kind: "anonymous" });
		expect(seen.acting).toEqual({ kind: "anonymous" });
		expect(deps.transact).toHaveBeenCalledWith(TODOS, expect.any(Function));
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it("reads a JSON body and checks it against the input and output schemas", async () => {
		const { call, seen } = fixture();
		const ok = await call("POST", "/write", { body: '{"n":3}' });
		expect(ok!.status).toBe(200);
		expect(seen.input).toEqual({ n: 3 });
		expect((await call("POST", "/write", { body: '{"n":"x"}' }))!.status).toBe(
			400,
		);
		expect((await call("POST", "/write", { body: "{not json" }))!.status).toBe(
			400,
		);
	});

	it("answers 204 when the handler returns nothing", async () => {
		const { call } = fixture();
		const response = await call("DELETE", "/gone");
		expect(response!.status).toBe(204);
	});

	it("takes the signed-in user as the actor on a public route", async () => {
		const { call, seen } = fixture();
		await call("GET", "/public/1", { locals: SIGNED_IN });
		expect(seen.actor).toEqual({ kind: "user", id: "u1" });
	});

	it("answers a handler that may not do something for its caller with 401 or 403", async () => {
		const { call, handler } = fixture();
		handler.mockRejectedValue(new AccessDenied());
		const visitor = await call("GET", "/public/1");
		expect(visitor!.status).toBe(401);
		expect(await visitor!.json()).toEqual({ code: "unauthenticated" });
		const user = await call("GET", "/public/1", { locals: SIGNED_IN });
		expect(user!.status).toBe(403);
		expect(await user!.json()).toEqual({ code: "forbidden" });
	});

	it("lets any other failure of a handler through unchanged", async () => {
		const { call, handler } = fixture();
		handler.mockRejectedValue(new Error("database unavailable"));
		await expect(call("GET", "/public/1")).rejects.toThrow(
			"database unavailable",
		);
	});

	it("checks the route's permission against the signed-in user", async () => {
		const { call, seen } = fixture();
		const response = await call("GET", "/secret", { locals: SIGNED_IN });
		expect(response!.status).toBe(200);
		expect(seen.actor).toEqual({ kind: "user", id: "u1" });
		await expect(
			call("GET", "/secret", { locals: ANON }),
		).rejects.toMatchObject({
			status: 401,
		});
	});

	it("requires a token that verifies on a token route, and answers 401 otherwise", async () => {
		const verified: Actor = {
			kind: "token",
			id: "t1",
			scopes: new Set(),
		};
		const good = fixture({ kind: "accepted", actor: verified });
		const ok = await good.call("GET", "/token", { token: "abc" });
		expect(ok!.status).toBe(200);
		expect(good.seen.actor).toEqual({ kind: "token", id: "t1" });
		expect(good.seen.acting).toMatchObject({ kind: "token", id: "t1" });
		expect(good.deps.verifyToken).toHaveBeenCalledWith("abc");

		const none = await good.call("GET", "/token");
		expect(none!.status).toBe(401);
		expect(none!.headers.get("www-authenticate")).toBe('Bearer realm="api"');

		const unknown = fixture({ kind: "refused" });
		const rejected = await unknown.call("GET", "/token", { token: "abc" });
		expect(rejected!.status).toBe(401);
		expect(unknown.handler).not.toHaveBeenCalled();
	});

	it("passes the path parameters and the request headers to the handler", async () => {
		const { call, deps } = fixture();
		const seen: { params?: unknown; ifNoneMatch?: unknown } = {};
		deps.registrations.registrar(TODOS).routes.add({
			method: "GET",
			path: "/file/:name",
			auth: "public",
			handler: async (
				_input: unknown,
				ctx: { params: unknown; headers: Headers },
			) => {
				seen.params = ctx.params;
				seen.ifNoneMatch = ctx.headers.get("if-none-match");
				return undefined;
			},
		} as never);
		await call("GET", "/file/abc.ics", { headers: { "if-none-match": '"x"' } });
		expect(seen.params).toEqual({ name: "abc.ics" });
		expect(seen.ifNoneMatch).toBe('"x"');
	});

	it("sends a Response the handler built as it is, without validating it against the output", async () => {
		const { call, deps } = fixture();
		deps.registrations.registrar(TODOS).routes.add({
			method: "GET",
			path: "/raw",
			auth: "public",
			output: v.object({ ok: v.boolean() }),
			handler: async () =>
				new Response(null, {
					status: 304,
					headers: { etag: '"abc"', "content-type": "text/calendar" },
				}),
		} as never);
		const response = await call("GET", "/raw");
		expect(response!.status).toBe(304);
		expect(response!.headers.get("etag")).toBe('"abc"');
		expect(response!.headers.get("content-type")).toBe("text/calendar");
	});

	it("answers 429 with the seconds until the window ends when a token is over its budget", async () => {
		const limited = fixture({ kind: "limited", retryAfterSeconds: 42 });
		const response = await limited.call("GET", "/token", { token: "abc" });
		expect(response!.status).toBe(429);
		expect(response!.headers.get("retry-after")).toBe("42");
		await expect(response!.json()).resolves.toEqual({ code: "rate-limited" });
		expect(limited.handler).not.toHaveBeenCalled();
	});
});
