import {
	AccessDenied,
	type PluginId,
	type RouteContext,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import type { KeyCheck } from "../server/api-keys/service.ts";
import type { Actor } from "../server/permissions/types.ts";
import { createRegistrations } from "@tingbok/plugin-sdk/runtime/server";
import { acting } from "./acting.ts";
import {
	handleRoute,
	pluginPath,
	type RouteDeps,
	takesWithoutOrigin,
} from "./routes.ts";

vi.mock("../server/permissions/request.ts", () => ({
	actorOf: (locals: { user?: { id: string; groups: Set<string> } }) =>
		locals.user
			? { kind: "user", id: locals.user.id, groups: locals.user.groups }
			: { kind: "anonymous" },
	requirePermission: vi.fn(
		async (
			permission: string,
			resource: { id: string } | undefined,
			locals: { user?: unknown },
		) => {
			if (resource?.id === "closed")
				throw Object.assign(new Error("403"), { status: 403 });
			if (!locals.user) throw Object.assign(new Error("401"), { status: 401 });
			return {
				actor: { kind: "user", id: "u1", groups: new Set() },
				policy: {},
			};
		},
	),
}));

useLocale("en");

const TODOS = "builtin:todos" as PluginId;
const SIGNED_IN = {
	user: { id: "u1", groups: new Set<string>() },
	i18n: { locale: "de" },
} as unknown as App.Locals;
const ANON = { i18n: { locale: "en" } } as App.Locals;

function fixture(verified: KeyCheck = { kind: "refused" }) {
	const registrations = createRegistrations({
		isActive: (plugin) => plugin === TODOS,
		recordEvent: async () => undefined,
		signalLive: async () => undefined,
		subscribeEvent: vi.fn(),
		asSystem: (fn) => fn(),
		enqueue: vi.fn(async () => null),
		cancelQueued: vi.fn(async () => 0),
	});
	const plugin = registrations.registrar(TODOS);
	const seen: {
		input?: unknown;
		actor?: unknown;
		acting?: unknown;
		locale?: string;
	} = {};
	const handler = vi.fn(async (input: unknown, ctx: RouteContext) => {
		seen.input = input;
		seen.locale = ctx.locale;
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
		protocolRef: async (id) =>
			id === "missing"
				? undefined
				: { kind: "protocol", id, typeId: "t1", published: false },
		meetingTypeRef: async (id) =>
			id === "missing" ? undefined : { kind: "type", id },
	};
	const call = (
		method: "GET" | "POST" | "DELETE",
		path: string,
		options: {
			body?: BodyInit;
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
			// A body that is a stream can only be sent in this mode.
			duplex: "half",
		} as RequestInit);
		return handleRoute(
			{
				plugin: TODOS,
				method,
				segments: path
					.split("?", 1)[0]!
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

	it("tells the handler the language of the request", async () => {
		const { call, seen } = fixture();
		await call("GET", "/public/1");
		expect(seen.locale).toBe("en");
		await call("GET", "/public/1", { locals: SIGNED_IN });
		expect(seen.locale).toBe("de");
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

	it("hands the parameters of the query to every handler", async () => {
		const { call, deps } = fixture();
		const seen: (string | null)[] = [];
		deps.registrations.registrar(TODOS).routes.add({
			method: "POST",
			path: "/hook",
			auth: "public",
			handler: async (_input: unknown, ctx: { query: URLSearchParams }) => {
				seen.push(ctx.query.get("token"));
			},
		} as never);
		const response = await call("POST", "/hook?token=abc%20d");
		expect(response!.status).toBe(204);
		expect(seen).toEqual(["abc d"]);
	});

	it("never takes a post that another website may have caused for the signed-in user", async () => {
		const { call, seen } = fixture();
		const post = async (headers: Record<string, string>) => {
			await call("POST", "/write", {
				body: '{"n":3}',
				locals: SIGNED_IN,
				headers,
			});
			return seen.actor;
		};
		const own = { origin: "http://localhost" };
		const form = { "content-type": "text/plain" };
		expect(await post(form)).toEqual({ kind: "anonymous" });
		expect(seen.acting).toEqual({ kind: "anonymous" });
		expect(await post({ ...form, ...own })).toEqual({ kind: "user", id: "u1" });
		expect(await post({ "content-type": "application/json" })).toEqual({
			kind: "user",
			id: "u1",
		});
	});
});

describe("the body of a route", () => {
	function withBody(body: "raw" | "form", maxBytes = 1000) {
		const { call, deps } = fixture();
		const handler = vi.fn<(input: unknown) => Promise<void>>(async () => {});
		deps.registrations.registrar(TODOS).routes.add({
			method: "POST",
			path: "/body",
			auth: "public",
			body,
			maxBytes,
			handler,
		} as never);
		return {
			handler,
			post: async (
				content?: BodyInit,
				headers: Record<string, string> = {},
			): Promise<Response> =>
				(await call("POST", "/body", { body: content, headers }))!,
		};
	}

	/** A body that is sent in pieces, without a length; `sent` counts the pieces taken from it. */
	function pieces(...parts: string[]) {
		const state = { sent: 0, cancelled: false };
		const stream = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					const part = parts[state.sent];
					if (part === undefined) return controller.close();
					state.sent += 1;
					controller.enqueue(new TextEncoder().encode(part));
				},
				cancel() {
					state.cancelled = true;
				},
			},
			{ highWaterMark: 0 },
		);
		return { state, stream };
	}

	it("reaches a raw route byte by byte, whatever its type", async () => {
		const { post, handler } = withBody("raw");
		const bytes = new Uint8Array([0, 255, 10, 123]);
		const response = await post(bytes, { "content-type": "application/json" });
		expect(response.status).toBe(204);
		expect(handler.mock.calls[0]![0]).toEqual(bytes);
	});

	it("is empty for a raw route when the request has none", async () => {
		const { post, handler } = withBody("raw");
		await post();
		expect(handler.mock.calls[0]![0]).toEqual(new Uint8Array(0));
	});

	it("is put together from the pieces it arrives in", async () => {
		const { post, handler } = withBody("raw");
		await post(pieces("one ", "two").stream);
		expect(handler.mock.calls[0]![0]).toEqual(
			new TextEncoder().encode("one two"),
		);
	});

	it("reaches a form route with its fields and files", async () => {
		const { post, handler } = withBody("form");
		const form = new FormData();
		form.set("name", "Anna");
		form.set("file", new File(["content"], "notes.txt"));
		expect((await post(form)).status).toBe(204);
		const received = handler.mock.calls[0]![0] as FormData;
		expect(received.get("name")).toBe("Anna");
		const file = received.get("file") as File;
		expect(file.name).toBe("notes.txt");
		expect(await file.text()).toBe("content");
	});

	it("reaches a form route from a form without files", async () => {
		const { post, handler } = withBody("form");
		await post(new URLSearchParams({ command: "/todo", text: "a & b" }));
		const received = handler.mock.calls[0]![0] as FormData;
		expect([...received]).toEqual([
			["command", "/todo"],
			["text", "a & b"],
		]);
	});

	it("is refused by a form route when it is no form", async () => {
		const { post, handler } = withBody("form");
		const response = await post("{}", { "content-type": "application/json" });
		expect(response.status).toBe(400);
		expect((await post()).status).toBe(400);
		expect(handler).not.toHaveBeenCalled();
	});

	it.each(["raw", "form"] as const)(
		"is refused by a %s route when it says it is too large, without being read",
		async (body) => {
			const { post, handler } = withBody(body, 10);
			const { stream, state } = pieces("x");
			const response = await post(stream, { "content-length": "11" });
			expect(response.status).toBe(413);
			expect(await response.json()).toEqual({ code: "body-too-large" });
			expect(state.sent).toBe(0);
			expect(handler).not.toHaveBeenCalled();
		},
	);

	it("is refused as soon as it passes the limit, and the rest is not read", async () => {
		const { post, handler } = withBody("raw", 10);
		const { stream, state } = pieces("12345", "67890", "1", "never", "read");
		const response = await post(stream);
		expect(response.status).toBe(413);
		expect(state).toEqual({ sent: 3, cancelled: true });
		expect(handler).not.toHaveBeenCalled();
	});

	it("may be exactly as large as the limit", async () => {
		const { post } = withBody("raw", 10);
		expect((await post("1234567890")).status).toBe(204);
	});

	it("is refused with 413 when it is too large for the server", async () => {
		const { post } = withBody("raw");
		const tooLarge = Object.assign(new Error("Payload Too Large"), {
			status: 413,
		});
		const stream = new ReadableStream({
			pull: (controller) => controller.error(tooLarge),
		});
		expect((await post(stream)).status).toBe(413);
	});
});

describe("the resource of a route", () => {
	function withResource() {
		const { call, deps, handler } = fixture();
		const { routes } = deps.registrations.registrar(TODOS);
		routes.add({
			method: "GET",
			path: "/protocols/:protocol",
			permission: "core:protocol.read",
			resource: ({ protocol }: Record<string, string>) => ({
				protocolId: protocol,
			}),
			handler,
		} as never);
		routes.add({
			method: "GET",
			path: "/types/:type",
			permission: "core:meeting-type.read",
			resource: ({ type }: Record<string, string>) => ({ typeId: type }),
			handler,
		} as never);
		return { call, deps, handler };
	}

	it("is what the permission is checked against", async () => {
		const { call, handler } = withResource();
		const { requirePermission } =
			await import("../server/permissions/request.ts");
		await call("GET", "/protocols/p1", { locals: SIGNED_IN });
		expect(requirePermission).toHaveBeenLastCalledWith(
			"core:protocol.read",
			{ kind: "protocol", id: "p1", typeId: "t1", published: false },
			SIGNED_IN,
		);
		await call("GET", "/types/t7", { locals: SIGNED_IN });
		expect(requirePermission).toHaveBeenLastCalledWith(
			"core:meeting-type.read",
			{ kind: "type", id: "t7" },
			SIGNED_IN,
		);
		expect(handler).toHaveBeenCalledTimes(2);
	});

	it("is refused like a denial when it does not exist", async () => {
		const { call, handler } = withResource();
		for (const path of [
			"/protocols/missing",
			"/types/missing",
			"/protocols/closed",
		]) {
			await expect(
				call("GET", path, { locals: SIGNED_IN }),
			).rejects.toMatchObject({ status: 403 });
		}
		await expect(call("GET", "/protocols/missing")).rejects.toMatchObject({
			status: 401,
		});
		expect(handler).not.toHaveBeenCalled();
	});
});

describe("the path of a plugin", () => {
	it("is its id and the segments below", () => {
		expect(pluginPath("builtin/todos/public/1")).toEqual({
			plugin: TODOS,
			segments: ["public", "1"],
		});
		expect(pluginPath("builtin/todos")).toEqual({
			plugin: TODOS,
			segments: [],
		});
		for (const path of ["", "builtin", "builtin/", "Built In/todos/x"]) {
			expect(pluginPath(path)).toBeUndefined();
		}
	});

	it("takes a post without an origin only for an active route that needs no sign-in", () => {
		const { deps } = fixture();
		const takes = (path: string, method = "POST") =>
			takesWithoutOrigin(deps.registrations, path, method);
		expect(takes("builtin/todos/write")).toBe(true);
		expect(takes("builtin/todos/token", "GET")).toBe(true);
		expect(takes("builtin/todos/secret", "GET")).toBe(false);
		expect(takes("builtin/todos/write", "PUT")).toBe(false);
		expect(takes("builtin/other/write")).toBe(false);
		expect(takes("nothing")).toBe(false);
	});
});
