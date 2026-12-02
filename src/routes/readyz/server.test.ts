import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./+server.ts";

const readiness = vi.hoisted(() => ({ status: "ready" }));
vi.mock("#lib/server/db/index.ts", () => ({
	db: () => "db",
	codeVersion: () => 2,
}));
vi.mock("#lib/server/readiness.ts", () => ({
	checkReadiness: vi.fn(async (db: string, code: number) => ({
		...readiness,
		db,
		code,
	})),
}));

const get = () => GET({} as RequestEvent<Record<string, never>, "/readyz">);

describe("GET /readyz", () => {
	it("answers 200 with the checks when the instance is ready", async () => {
		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({
			status: "ready",
			db: "db",
			code: 2,
		});
	});

	it("answers 503 when it is not", async () => {
		readiness.status = "not-ready";
		const response = await get();
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({ status: "not-ready" });
	});
});
