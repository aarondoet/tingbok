import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { currentRequestId } from "./request-context.ts";

const log = vi.hoisted(() => ({
	debug: vi.fn(),
	info: vi.fn(),
}));
vi.mock("./log.ts", () => ({ logger: log }));

const { handleRequests, requestIdFrom } = await import("./requests.ts");

function event(
	headers: Record<string, string> = {},
	route: string | null = "/protocols/[id]",
	method = "GET",
) {
	return {
		request: new Request(
			"https://tingbok.test/protocols/secret-id?token=url-token",
			{
				method,
				headers,
			},
		),
		route: { id: route },
	} as unknown as RequestEvent;
}

describe("requestIdFrom", () => {
	it("keeps a well-formed ID from the caller", () => {
		expect(requestIdFrom("edge-7.a_B")).toBe("edge-7.a_B");
	});

	it("replaces a missing, malformed or overlong ID with a new one", () => {
		for (const header of [
			null,
			"",
			"has space",
			"line\nbreak",
			"x".repeat(65),
		]) {
			expect(requestIdFrom(header)).toMatch(/^[0-9a-f-]{36}$/);
		}
	});
});

describe("handleRequests", () => {
	it("runs the request in its own context, names it in the response and logs the request line", async () => {
		log.info.mockClear();
		const resolve = vi.fn(async () => {
			expect(currentRequestId()).toBe("caller-1");
			return new Response("ok", { status: 201 });
		});
		const response = await handleRequests({
			event: event({ "x-request-id": "caller-1" }),
			resolve,
		} as never);
		expect(response.status).toBe(201);
		expect(response.headers.get("x-request-id")).toBe("caller-1");
		expect(log.info).toHaveBeenCalledWith(
			{
				method: "GET",
				route: "/protocols/[id]",
				status: 201,
				durationMs: expect.any(Number),
			},
			"Request",
		);
	});

	it("logs the route pattern and no headers, cookies or URL values", async () => {
		log.info.mockClear();
		await handleRequests({
			event: event({
				authorization: "Bearer request-secret",
				cookie: "session=cookie-secret",
			}),
			resolve: async () => new Response(null),
		} as never);
		const logged = JSON.stringify(log.info.mock.calls);
		expect(logged).not.toContain("request-secret");
		expect(logged).not.toContain("cookie-secret");
		expect(logged).not.toContain("url-token");
		expect(logged).not.toContain("secret-id");
	});

	it("logs probe routes at debug, unmatched requests with a placeholder route, and failures as 500", async () => {
		log.info.mockClear();
		log.debug.mockClear();
		await handleRequests({
			event: event({}, "/readyz"),
			resolve: async () => new Response(null),
		} as never);
		expect(log.debug).toHaveBeenCalledWith(
			expect.objectContaining({ route: "/readyz", status: 200 }),
			"Request",
		);
		await handleRequests({
			event: event({}, null, "POST"),
			resolve: async () => new Response(null, { status: 404 }),
		} as never);
		expect(log.info).toHaveBeenLastCalledWith(
			expect.objectContaining({
				method: "POST",
				route: "unmatched",
				status: 404,
			}),
			"Request",
		);
		await expect(
			handleRequests({
				event: event(),
				resolve: async () => {
					throw new Error("boom");
				},
			} as never),
		).rejects.toThrow("boom");
		expect(log.info).toHaveBeenLastCalledWith(
			expect.objectContaining({ status: 500 }),
			"Request",
		);
	});
});
