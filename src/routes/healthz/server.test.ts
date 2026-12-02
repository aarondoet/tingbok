import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./+server.ts";

vi.mock("#lib/server/version.ts", () => ({ appVersion: "1.2.3" }));

describe("GET /healthz", () => {
	it("answers 200 with the app version", async () => {
		const response = await GET(
			{} as RequestEvent<Record<string, never>, "/healthz">,
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok", version: "1.2.3" });
	});
});
