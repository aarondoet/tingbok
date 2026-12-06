import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./+server.ts";

const readiness = vi.hoisted(() => ({ status: "ready" }));
vi.mock("#lib/server/bus/index.ts", () => ({ checkBus: "bus" }));
vi.mock("#lib/server/db/index.ts", () => ({
	db: () => "db",
	codeVersion: () => 2,
}));
vi.mock("#lib/server/readiness.ts", () => ({
	checkReadiness: vi.fn(
		async (
			db: string,
			code: number,
			_log: unknown,
			_jobs: unknown,
			storage: () => Promise<unknown>,
		) => ({
			...readiness,
			db,
			code,
			storage: await storage(),
		}),
	),
}));
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ storage: "storage-config" }),
}));
vi.mock("#lib/server/storage/health.ts", () => ({
	checkStorage: vi.fn(async (storage: string) => ({
		status: "ok",
		backend: "local",
		from: storage,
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
			storage: { status: "ok", backend: "local", from: "storage-config" },
		});
	});

	it("answers 503 when it is not", async () => {
		readiness.status = "not-ready";
		const response = await get();
		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({ status: "not-ready" });
	});
});
