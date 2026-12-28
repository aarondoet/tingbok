import { isRedirect } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./+server.ts";

const start = vi.hoisted(() => vi.fn());
const rateLimit = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({
	auth: () => ({ confirmation: { start } }),
}));
vi.mock("#lib/server/ratelimit/index.ts", () => ({ rateLimit }));

const SIGNED_IN = {
	user: { id: "u1", email: "ida@example.org" },
	session: { id: "s1" },
};

/** Posts the form; where it leads, and the cookies it set. */
async function post(
	redirect: string,
	locals: object = SIGNED_IN,
	origin = "http://localhost:4173",
) {
	const set = vi.fn();
	const thrown: unknown = await Promise.resolve(
		POST({
			cookies: { set },
			locals,
			url: new URL(`${origin}/auth/confirm`),
			request: new Request(`${origin}/auth/confirm`, {
				method: "POST",
				body: new URLSearchParams({ redirect }),
			}),
		} as never),
	).catch((error: unknown) => error);
	if (!isRedirect(thrown)) throw thrown;
	expect(thrown.status).toBe(303);
	return { location: thrown.location, set };
}

beforeEach(() => {
	start.mockReset();
	rateLimit.mockReset().mockResolvedValue({ allowed: true });
});

describe("POST /auth/confirm", () => {
	it("sends the browser to the provider, with the attempt in a cookie for the callback", async () => {
		start.mockResolvedValue({
			url: "http://idp/authorize?x=1",
			cookie: "sealed",
		});
		const { location, set } = await post("/p/board/1");
		expect(location).toBe("http://idp/authorize?x=1");
		expect(start).toHaveBeenCalledExactlyOnceWith(
			{ userId: "u1", email: "ida@example.org", sessionId: "s1" },
			"/p/board/1",
		);
		expect(set).toHaveBeenCalledExactlyOnceWith("tingbok.confirm", "sealed", {
			path: "/api/auth",
			httpOnly: true,
			sameSite: "lax",
			secure: false,
			maxAge: 600,
		});
		expect(rateLimit).toHaveBeenCalledWith({
			key: "auth-confirm:u1",
			limit: 10,
			windowSeconds: 600,
		});
		const secure = await post("/", SIGNED_IN, "https://tingbok.example");
		expect(secure.set).toHaveBeenCalledWith(
			"tingbok.confirm",
			"sealed",
			expect.objectContaining({ secure: true }),
		);
	});

	it("returns only to same-site paths", async () => {
		start.mockResolvedValue({ url: "http://idp/", cookie: "sealed" });
		await post("https://evil.example/");
		expect(start).toHaveBeenCalledWith(expect.anything(), "/");
	});

	it("asks somebody without a session to sign in first", async () => {
		expect((await post("/x", {})).location).toBe(
			"/login?redirect=%2Fconfirm%3Fredirect%3D%252Fx",
		);
		expect(start).not.toHaveBeenCalled();
	});

	it("says so after too many attempts, and when the provider cannot be reached", async () => {
		rateLimit.mockResolvedValueOnce({ allowed: false });
		expect((await post("/x")).location).toBe(
			"/confirm?redirect=%2Fx&error=rate-limited",
		);
		expect(start).not.toHaveBeenCalled();
		start.mockRejectedValue(new Error("unreachable"));
		const { location, set } = await post("/x");
		expect(location).toBe("/confirm?redirect=%2Fx&error=failed");
		expect(set).not.toHaveBeenCalled();
	});
});
