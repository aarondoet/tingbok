import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { authHeaders, handleAuth, withClientAddress } from "./handle.ts";

const handler = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock("./index.ts", () => ({
	auth: () => ({ handler, api: { getSession } }),
}));

function event(path: string, headers: Record<string, string> = {}) {
	return {
		url: new URL(`http://localhost:4173${path}`),
		request: new Request(`http://localhost:4173${path}`, { headers }),
		getClientAddress: () => "203.0.113.9",
		locals: {} as App.Locals,
	} as unknown as RequestEvent;
}

describe("withClientAddress", () => {
	it("replaces X-Forwarded-For with the address adapter-node determined", () => {
		const request = new Request("http://localhost/api/auth/sign-in/social", {
			method: "POST",
			headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8", cookie: "a=b" },
			body: "{}",
		});
		const copy = withClientAddress(request, "203.0.113.9");
		expect(copy.headers.get("x-forwarded-for")).toBe("203.0.113.9");
		expect(copy.headers.get("cookie")).toBe("a=b");
		expect(copy.method).toBe("POST");
	});
});

describe("authHeaders", () => {
	it("copies the request's headers with the client's address", () => {
		const headers = authHeaders(
			event("/auth/sign-in", { "x-forwarded-for": "6.6.6.6", cookie: "x=1" }),
		);
		expect(headers.get("x-forwarded-for")).toBe("203.0.113.9");
		expect(headers.get("cookie")).toBe("x=1");
	});
});

describe("handleAuth", () => {
	it("serves better-auth's endpoints with the client's address", async () => {
		const answer = new Response("ok");
		handler.mockResolvedValueOnce(answer);
		const resolve = vi.fn();
		const response = await handleAuth({
			event: event("/api/auth/callback/oidc", { "x-forwarded-for": "6.6.6.6" }),
			resolve,
		});
		expect(response).toBe(answer);
		expect(resolve).not.toHaveBeenCalled();
		expect(
			(handler.mock.calls[0]![0] as Request).headers.get("x-forwarded-for"),
		).toBe("203.0.113.9");
	});

	it("leaves better-auth's other paths to the app, which answers 404", async () => {
		getSession.mockResolvedValue({ headers: new Headers(), response: null });
		for (const path of [
			"/api/auth/sign-in/email",
			"/api/auth/sign-in/social",
			"/api/auth/get-session",
			"/api/auth/update-user",
			"/api/auth/callback",
			"/api/auth/callback/oidc/x",
			"/api/auth/error",
		]) {
			const page = new Response("not found", { status: 404 });
			const response = await handleAuth({
				event: event(path),
				resolve: async () => page,
			});
			expect(response, path).toBe(page);
		}
		expect(handler).not.toHaveBeenCalled();
		getSession.mockReset();
	});

	it("puts the signed-in user and session into locals and passes a renewed cookie on", async () => {
		const renewed = new Headers();
		renewed.append("set-cookie", "tingbok.session_token=new; Path=/");
		getSession.mockResolvedValueOnce({
			headers: renewed,
			response: {
				user: {
					id: "u1",
					name: "Ida",
					email: "ida@example.org",
					locale: "de",
					image: null,
				},
				session: { id: "s1", token: "secret" },
			},
		});
		const e = event("/", { cookie: "tingbok.session_token=old" });
		const response = await handleAuth({
			event: e,
			resolve: async () => new Response("page"),
		});
		expect(e.locals.user).toEqual({
			id: "u1",
			name: "Ida",
			email: "ida@example.org",
			locale: "de",
		});
		expect(e.locals.session).toEqual({ id: "s1" });
		expect(response.headers.getSetCookie()).toEqual([
			"tingbok.session_token=new; Path=/",
		]);
		expect(getSession.mock.calls[0]![0].headers.get("cookie")).toBe(
			"tingbok.session_token=old",
		);
	});

	it("leaves locals empty without a session", async () => {
		getSession.mockResolvedValueOnce({
			headers: new Headers(),
			response: null,
		});
		const e = event("/");
		const response = await handleAuth({
			event: e,
			resolve: async () => new Response("page"),
		});
		expect(e.locals.user).toBeUndefined();
		expect(e.locals.session).toBeUndefined();
		expect(response.headers.getSetCookie()).toEqual([]);
	});
});
