import type { RequestEvent } from "@sveltejs/kit";
import { expect, it, vi } from "vitest";
import { POST } from "./+server.ts";

const signOut = vi.hoisted(() => vi.fn());
const endSession = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({
	auth: () => ({ api: { signOut } }),
}));
vi.mock("#lib/server/auth/sessions.ts", () => ({ endSession }));
vi.mock("#lib/server/db/index.ts", () => ({
	transaction: (work: (tx: unknown) => unknown) => work("tx"),
}));

const request = () =>
	new Request("http://localhost/auth/sign-out", {
		method: "POST",
		headers: { cookie: "tingbok.session_token=abc", "user-agent": "Firefox" },
	});

it("ends the session with its audit entry, clears its cookie and shows the start page", async () => {
	signOut.mockResolvedValueOnce(
		new Response("{}", {
			headers: { "set-cookie": "tingbok.session_token=; Max-Age=0; Path=/" },
		}),
	);
	const response = await POST({
		request: request(),
		getClientAddress: () => "203.0.113.9",
		locals: { user: { id: "u1" }, session: { id: "s1" } },
	} as unknown as RequestEvent as never);
	expect(endSession).toHaveBeenCalledExactlyOnceWith("tx", "u1", "s1", {
		ip: "203.0.113.9",
		userAgent: "Firefox",
	});
	expect(response.status).toBe(303);
	expect(response.headers.get("location")).toBe("/");
	expect(response.headers.getSetCookie()).toEqual([
		"tingbok.session_token=; Max-Age=0; Path=/",
	]);
	const { headers, asResponse } = signOut.mock.calls[0]![0];
	expect(asResponse).toBe(true);
	expect(headers.get("cookie")).toBe("tingbok.session_token=abc");
	expect(headers.get("x-forwarded-for")).toBe("203.0.113.9");
});

it("only clears the cookie when nobody is signed in", async () => {
	endSession.mockClear();
	signOut.mockResolvedValueOnce(new Response("{}"));
	const response = await POST({
		request: request(),
		getClientAddress: () => "203.0.113.9",
		locals: {},
	} as unknown as RequestEvent as never);
	expect(response.status).toBe(303);
	expect(endSession).not.toHaveBeenCalled();
});
