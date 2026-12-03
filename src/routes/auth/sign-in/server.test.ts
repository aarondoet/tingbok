import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./+server.ts";

const handler = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({ auth: () => ({ handler }) }));

function post(fields: Record<string, string>) {
	return POST({
		url: new URL("http://localhost:4173/auth/sign-in"),
		request: new Request("http://localhost:4173/auth/sign-in", {
			method: "POST",
			body: new URLSearchParams(fields),
			headers: { cookie: "locale=de", "x-forwarded-for": "6.6.6.6" },
		}),
		getClientAddress: () => "203.0.113.9",
	} as unknown as RequestEvent as never);
}

beforeEach(() => {
	handler.mockReset();
});

describe("POST /auth/sign-in", () => {
	it("asks better-auth for the provider's address and redirects there with the state cookie", async () => {
		handler.mockResolvedValueOnce(
			new Response(
				JSON.stringify({ url: "http://idp/authorize?x=1", redirect: true }),
				{
					headers: { "set-cookie": "tingbok.state=abc; Path=/; HttpOnly" },
				},
			),
		);
		const response = await post({ redirect: "/protocols" });
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("http://idp/authorize?x=1");
		expect(response.headers.getSetCookie()).toEqual([
			"tingbok.state=abc; Path=/; HttpOnly",
		]);

		const request = handler.mock.calls[0]![0] as Request;
		expect(request.url).toBe("http://localhost:4173/api/auth/sign-in/social");
		expect(request.method).toBe("POST");
		expect(request.headers.get("content-type")).toBe("application/json");
		expect(request.headers.get("origin")).toBe("http://localhost:4173");
		expect(request.headers.get("x-forwarded-for")).toBe("203.0.113.9");
		expect(request.headers.get("cookie")).toBe("locale=de");
		expect(await request.json()).toEqual({
			provider: "oidc",
			callbackURL: "/protocols",
			errorCallbackURL: "/login?redirect=%2Fprotocols",
		});
	});

	it("returns only to same-site paths", async () => {
		handler.mockResolvedValueOnce(
			Response.json({ url: "http://idp/authorize" }),
		);
		await post({ redirect: "https://evil.example/" });
		expect(await (handler.mock.calls[0]![0] as Request).json()).toMatchObject({
			callbackURL: "/",
			errorCallbackURL: "/login",
		});
	});

	it("shows the sign-in page with a notice when the rate limit is reached", async () => {
		handler.mockResolvedValueOnce(new Response("{}", { status: 429 }));
		const response = await post({ redirect: "/protocols" });
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe(
			"/login?redirect=%2Fprotocols&error=rate-limited",
		);
	});

	it("shows the sign-in page with a notice when signing in cannot start", async () => {
		handler.mockResolvedValueOnce(new Response("{}", { status: 404 }));
		expect((await post({})).headers.get("location")).toBe(
			"/login?error=failed",
		);
		handler.mockResolvedValueOnce(Response.json({}));
		expect((await post({})).headers.get("location")).toBe(
			"/login?error=failed",
		);
	});
});
