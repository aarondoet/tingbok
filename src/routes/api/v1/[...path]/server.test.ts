import type { RequestEvent } from "@sveltejs/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({
	handleApi: vi.fn(async () => new Response("answer", { status: 200 })),
}));
vi.mock("#lib/server/api/router.ts", () => router);
vi.mock("#lib/server/api/instance.ts", () => ({
	apiEnv: () => ({ env: "instance" }),
}));
vi.mock("#lib/server/permissions/request.ts", () => ({
	actorOf: () => ({ kind: "anonymous" }),
}));
vi.mock("#lib/server/audit/log.ts", () => ({
	auditRequestOf: () => ({ ip: "198.51.100.2" }),
}));

import * as route from "./+server.ts";

function event(method: string, path: string) {
	const url = new URL(`http://tingbok.test${path}`);
	return {
		request: new Request(url, { method }),
		url,
		locals: { i18n: { locale: "de" } },
		getClientAddress: () => "198.51.100.2",
	} as unknown as RequestEvent<Record<string, string>, "/api/v1/[...path]">;
}

describe("the core API route", () => {
	beforeEach(() => vi.clearAllMocks());

	it.each(["GET", "POST", "PUT", "PATCH", "DELETE"] as const)(
		"hands %s to the router with the caller and the request's address",
		async (method) => {
			const response = await route[method](
				event(method, "/api/v1/meeting-types") as never,
			);
			expect(response.status).toBe(200);
			expect(router.handleApi).toHaveBeenCalledWith(
				{
					method,
					url: new URL("http://tingbok.test/api/v1/meeting-types"),
					request: expect.any(Request),
					actor: { kind: "anonymous" },
					ip: "198.51.100.2",
					locale: "de",
					auditRequest: { ip: "198.51.100.2" },
				},
				{ env: "instance" },
			);
		},
	);
});
