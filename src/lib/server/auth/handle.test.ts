import { isRedirect, type RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import {
	authHeaders,
	failedSignInReason,
	handleAuth,
	recordFailedSignIn,
	withClientAddress,
} from "./handle.ts";

const handler = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
const current = vi.hoisted(() => vi.fn());
const context = vi.hoisted(() => ({
	authCookies: {
		sessionToken: {
			name: "__Secure-tingbok.session_token",
			attributes: { secure: true as boolean | undefined },
		},
	},
}));
const confirmation = vi.hoisted(() => ({
	isAnswerTo: vi.fn(() => false),
	finish: vi.fn(),
}));
const auditLoginFailed = vi.hoisted(() => vi.fn());
const auditConfirmation = vi.hoisted(() => vi.fn());
vi.mock("../audit/core.ts", () => ({ auditConfirmation, auditLoginFailed }));
vi.mock("../db/index.ts", () => ({ db: () => "pool" }));
vi.mock("./index.ts", () => ({
	auth: () => ({
		handler,
		api: { getSession },
		groups: { current },
		confirmation,
		$context: Promise.resolve(context),
	}),
}));

function event(
	path: string,
	headers: Record<string, string> = {},
	{
		method = "GET",
		isRemoteRequest = false,
		isDataRequest = false,
		cookie = undefined as string | undefined,
	} = {},
) {
	return {
		url: new URL(`http://localhost:4173${path}`),
		request: new Request(`http://localhost:4173${path}`, { headers, method }),
		getClientAddress: () => "203.0.113.9",
		locals: {} as App.Locals,
		cookies: { delete: vi.fn(), get: vi.fn(() => cookie) },
		isRemoteRequest,
		isDataRequest,
	} as unknown as RequestEvent;
}

const signedIn = {
	headers: new Headers(),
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
};

/** better-auth's answer to a cookie whose session does not exist: no session, and the cookie's removal. */
const deadCookie = () => ({
	headers: new Headers({
		"set-cookie": "__Secure-tingbok.session_token=; Max-Age=0; Path=/",
	}),
	response: null,
});

/** Requests the page sends on its own, whose answer the user does not see. */
const BACKGROUND: [Record<string, string>, Parameters<typeof event>[2]][] = [
	[{}, { isRemoteRequest: true }],
	[{}, { method: "POST" }],
	[{}, { method: "HEAD", isRemoteRequest: true }],
	[{ "sec-fetch-dest": "empty" }, {}],
	[{ "sec-fetch-dest": "image" }, {}],
];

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

	describe("when somebody signed in again to confirm a step", () => {
		const back = () =>
			event("/api/auth/callback/oidc?state=s&code=c", {}, { cookie: "sealed" });
		const finish = async (e: RequestEvent) => {
			confirmation.isAnswerTo.mockReturnValueOnce(true);
			handler.mockClear();
			const resolve = vi.fn();
			const thrown: unknown = await Promise.resolve(
				handleAuth({ event: e, resolve }),
			).catch((error: unknown) => error);
			expect(resolve).not.toHaveBeenCalled();
			expect(handler).not.toHaveBeenCalled();
			if (!isRedirect(thrown)) throw thrown;
			expect(thrown.status).toBe(303);
			return thrown.location;
		};

		it("goes on to where they came from, and records it", async () => {
			getSession.mockResolvedValueOnce(signedIn.response);
			confirmation.finish.mockResolvedValueOnce({ to: "/p/board/1#sign" });
			const e = back();
			expect(await finish(e)).toBe("/p/board/1#sign");
			expect(confirmation.isAnswerTo).toHaveBeenLastCalledWith(
				e.url.searchParams,
				"sealed",
			);
			const who = { userId: "u1", sessionId: "s1" };
			expect(confirmation.finish).toHaveBeenLastCalledWith(
				e.url.searchParams,
				"sealed",
				who,
			);
			expect(e.cookies.delete).toHaveBeenCalledWith("tingbok.confirm", {
				path: "/api/auth",
			});
			expect(auditConfirmation).toHaveBeenLastCalledWith("pool", {
				...who,
				reason: undefined,
				request: { ip: "203.0.113.9" },
			});
		});

		it("returns to the page that says what went wrong", async () => {
			getSession.mockResolvedValueOnce(signedIn.response);
			confirmation.finish.mockResolvedValueOnce({
				to: "/x",
				problem: "not-fresh",
				detail: "why",
			});
			expect(await finish(back())).toBe(
				"/confirm?redirect=%2Fx&error=not-fresh",
			);
			expect(auditConfirmation).toHaveBeenLastCalledWith(
				"pool",
				expect.objectContaining({ userId: "u1", reason: "not-fresh" }),
			);
		});

		it("records nothing about a session that has ended meanwhile", async () => {
			auditConfirmation.mockClear();
			getSession.mockResolvedValueOnce(null);
			confirmation.finish.mockResolvedValueOnce({ to: "/x", problem: "ended" });
			expect(await finish(back())).toBe("/confirm?redirect=%2Fx&error=ended");
			expect(confirmation.finish).toHaveBeenLastCalledWith(
				expect.anything(),
				"sealed",
				undefined,
			);
			expect(auditConfirmation).not.toHaveBeenCalled();
		});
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
		current.mockResolvedValueOnce({
			kind: "groups",
			groups: new Set(["member"]),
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
			groups: new Set(["member"]),
		});
		expect(current).toHaveBeenCalledWith("u1");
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

	it("sends a page request to the sign-in page when the refresh ended the session", async () => {
		getSession.mockResolvedValueOnce(signedIn);
		current.mockResolvedValueOnce({ kind: "ended", reason: "rejected" });
		const e = event("/meetings?type=board");
		const resolve = vi.fn();
		const thrown = await Promise.resolve(
			handleAuth({ event: e, resolve }),
		).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location:
				"/login?redirect=%2Fmeetings%3Ftype%3Dboard&error=session-ended",
		});
		expect(resolve).not.toHaveBeenCalled();
		expect(e.locals.user).toBeUndefined();
		expect(e.cookies.delete).toHaveBeenCalledWith(
			"__Secure-tingbok.session_token",
			{ path: "/", httpOnly: true, sameSite: "lax", secure: true },
		);
	});

	it("says on the sign-in page when the session expired during an outage", async () => {
		getSession.mockResolvedValueOnce(signedIn);
		current.mockResolvedValueOnce({ kind: "ended", reason: "expired" });
		const thrown = await Promise.resolve(
			handleAuth({ event: event("/"), resolve: vi.fn() }),
		).catch((error: unknown) => error);
		expect(thrown).toMatchObject({
			status: 303,
			location: "/login?error=session-expired",
		});
	});

	it("goes on signed out for other requests when the session ended, and leaves the cookie", async () => {
		for (const [headers, options] of BACKGROUND) {
			getSession.mockResolvedValueOnce(signedIn);
			current.mockResolvedValueOnce({ kind: "ended", reason: "expired" });
			const e = event("/_app/remote/x", headers, options);
			const page = new Response("401", { status: 401 });
			const label = JSON.stringify([headers, options]);
			expect(
				await handleAuth({ event: e, resolve: async () => page }),
				label,
			).toBe(page);
			expect(e.locals.user, label).toBeUndefined();
			expect(e.cookies.delete, label).not.toHaveBeenCalled();
		}
	});

	it("sends the next page load to the sign-in page when the cookie's session no longer exists", async () => {
		for (const [headers, options] of [
			[{}, {}],
			[{ "sec-fetch-dest": "document" }, {}],
			[{ "sec-fetch-dest": "empty" }, { isDataRequest: true }],
		] as const) {
			getSession.mockResolvedValueOnce(deadCookie());
			const e = event("/meetings?type=board", headers, {
				...options,
				cookie: "dead",
			});
			const resolve = vi.fn();
			const thrown = await Promise.resolve(
				handleAuth({ event: e, resolve }),
			).catch((error: unknown) => error);
			expect(isRedirect(thrown)).toBe(true);
			expect(thrown).toMatchObject({
				status: 303,
				location: "/login?redirect=%2Fmeetings%3Ftype%3Dboard&error=signed-out",
			});
			expect(resolve).not.toHaveBeenCalled();
			expect(e.cookies.get).toHaveBeenCalledWith(
				"__Secure-tingbok.session_token",
			);
			expect(e.cookies.delete).toHaveBeenCalledWith(
				"__Secure-tingbok.session_token",
				{ path: "/", httpOnly: true, sameSite: "lax", secure: true },
			);
		}
	});

	it("keeps a dead cookie on other requests, so that the next page load can explain it", async () => {
		for (const [headers, options] of BACKGROUND) {
			getSession.mockResolvedValueOnce(deadCookie());
			const e = event("/_app/remote/x", headers, {
				...options,
				cookie: "dead",
			});
			const response = await handleAuth({
				event: e,
				resolve: async () => new Response("401", { status: 401 }),
			});
			const label = JSON.stringify([headers, options]);
			expect(e.locals.user, label).toBeUndefined();
			expect(e.cookies.delete, label).not.toHaveBeenCalled();
			expect(response.headers.getSetCookie(), label).toEqual([]);
		}
	});

	it("shows the sign-in page itself with a dead cookie, and clears it", async () => {
		getSession.mockResolvedValueOnce(deadCookie());
		const e = event("/login?redirect=%2Fmeetings", {}, { cookie: "dead" });
		const page = new Response("sign in");
		expect(await handleAuth({ event: e, resolve: async () => page })).toBe(
			page,
		);
		expect(e.cookies.delete).toHaveBeenCalledOnce();
	});

	it("clears a cookie without the Secure flag over plain http", async () => {
		context.authCookies.sessionToken.attributes.secure = undefined;
		getSession.mockResolvedValueOnce(signedIn);
		current.mockResolvedValueOnce({ kind: "ended", reason: "rejected" });
		const e = event("/", {}, { method: "HEAD" });
		await Promise.resolve(handleAuth({ event: e, resolve: vi.fn() })).catch(
			() => {},
		);
		expect(e.cookies.delete).toHaveBeenCalledWith(
			"__Secure-tingbok.session_token",
			expect.objectContaining({ secure: false }),
		);
	});
});

describe("failedSignInReason", () => {
	const redirect = (location: string, status = 302) =>
		new Response(null, { status, headers: { location } });

	it("reads the error of a redirect", () => {
		expect(
			failedSignInReason(
				redirect("/login?error=access_denied&error_description=x"),
			),
		).toBe("access_denied");
		expect(
			failedSignInReason(
				redirect("http://localhost:4173/login?error=state_mismatch"),
			),
		).toBe("state_mismatch");
		expect(failedSignInReason(redirect("/login?error="))).toBe("unknown");
		expect(
			failedSignInReason(redirect(`/login?error=${"x".repeat(300)}`)),
		).toBe("x".repeat(100));
	});

	it("names a refused or broken callback by its status", () => {
		expect(failedSignInReason(new Response(null, { status: 429 }))).toBe(
			"rate-limited",
		);
		expect(failedSignInReason(new Response(null, { status: 500 }))).toBe(
			"status-500",
		);
	});

	it("is undefined for a sign-in that went on", () => {
		expect(failedSignInReason(redirect("/"))).toBeUndefined();
		expect(
			failedSignInReason(redirect("/no-groups?redirect=%2Fx")),
		).toBeUndefined();
		expect(
			failedSignInReason(redirect("/api/auth/callback/oidc?code=c&state=s")),
		).toBeUndefined();
		expect(failedSignInReason(new Response("ok"))).toBeUndefined();
	});
});

describe("recordFailedSignIn", () => {
	it("audits a failed callback with the visitor's address", async () => {
		auditLoginFailed.mockClear();
		await recordFailedSignIn(
			event("/api/auth/callback/oidc", { "user-agent": "Firefox" }),
			new Response(null, {
				status: 302,
				headers: { location: "/login?error=access_denied" },
			}),
		);
		expect(auditLoginFailed).toHaveBeenCalledExactlyOnceWith("pool", {
			reason: "access_denied",
			request: { ip: "203.0.113.9", userAgent: "Firefox" },
		});
	});

	it("records nothing for a successful callback", async () => {
		auditLoginFailed.mockClear();
		await recordFailedSignIn(
			event("/api/auth/callback/oidc"),
			new Response(null, { status: 302, headers: { location: "/" } }),
		);
		expect(auditLoginFailed).not.toHaveBeenCalled();
	});

	it("logs when the entry cannot be written, and does not throw", async () => {
		const failure = new Error("database down");
		auditLoginFailed.mockRejectedValueOnce(failure);
		const log = { error: vi.fn() };
		await recordFailedSignIn(
			event("/api/auth/callback/oidc"),
			new Response(null, { status: 429 }),
			log,
		);
		expect(log.error).toHaveBeenCalledExactlyOnceWith(
			{ err: failure, reason: "rate-limited" },
			"A failed sign-in could not be audited",
		);
	});

	it("is checked for every callback that handleAuth serves", async () => {
		auditLoginFailed.mockClear();
		handler.mockResolvedValueOnce(
			new Response(null, {
				status: 302,
				headers: { location: "/login?error=invalid_code" },
			}),
		);
		await handleAuth({
			event: event("/api/auth/callback/oidc"),
			resolve: vi.fn(),
		});
		expect(auditLoginFailed).toHaveBeenCalledOnce();
	});
});
