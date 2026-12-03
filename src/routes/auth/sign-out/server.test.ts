import type { RequestEvent } from "@sveltejs/kit";
import { expect, it, vi } from "vitest";
import { POST } from "./+server.ts";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({
	auth: () => ({ api: { signOut } }),
}));

it("ends the session, clears its cookie and shows the start page", async () => {
	signOut.mockResolvedValueOnce(
		new Response("{}", {
			headers: { "set-cookie": "tingbok.session_token=; Max-Age=0; Path=/" },
		}),
	);
	const response = await POST({
		request: new Request("http://localhost/auth/sign-out", {
			method: "POST",
			headers: { cookie: "tingbok.session_token=abc" },
		}),
		getClientAddress: () => "203.0.113.9",
	} as unknown as RequestEvent as never);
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
