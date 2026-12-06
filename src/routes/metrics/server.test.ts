import type { RequestEvent } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./+server.ts";

const state = vi.hoisted(() => ({
	metricsToken: undefined as string | undefined,
}));
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({
		metricsToken:
			state.metricsToken === undefined
				? undefined
				: { reveal: () => state.metricsToken },
		storage: "storage-config",
	}),
}));
vi.mock("#lib/server/bus/index.ts", () => ({
	checkBus: "bus",
	busMessageCounts: () => [],
}));
vi.mock("#lib/server/db/index.ts", () => ({
	db: () => "db",
	codeVersion: () => 2,
}));
vi.mock("#lib/server/jobs/index.ts", () => ({ checkJobs: "jobs" }));
vi.mock("#lib/server/log.ts", () => ({ logger: "logger" }));
vi.mock("#lib/server/version.ts", () => ({ appVersion: "9.9.9" }));
vi.mock("#lib/server/storage/health.ts", () => ({
	checkStorage: async () => ({ status: "ok", backend: "local" }),
}));
vi.mock("#lib/server/readiness.ts", () => ({
	checkReadiness: vi.fn(
		async (
			_db: unknown,
			_code: unknown,
			_log: unknown,
			_jobs: unknown,
			storage: () => Promise<unknown>,
		) => ({
			status: "ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "ok" },
				jobs: { status: "unknown" },
				storage: await storage(),
				bus: { status: "unknown" },
			},
		}),
	),
}));

const get = (authorization?: string) =>
	GET({
		request: new Request("https://tingbok.test/metrics", {
			headers: authorization === undefined ? {} : { authorization },
		}),
	} as unknown as RequestEvent<Record<string, never>, "/metrics">);

describe("GET /metrics", () => {
	it("does not exist without a metrics token", async () => {
		state.metricsToken = undefined;
		await expect(get("Bearer anything")).rejects.toMatchObject({ status: 404 });
	});

	it("answers 401 without the token, with a challenge, and never shows the metrics", async () => {
		state.metricsToken = "metrics-token-1";
		for (const header of [undefined, "Bearer wrong", "Basic metrics-token-1"]) {
			const response = await get(header);
			expect(response.status).toBe(401);
			expect(response.headers.get("www-authenticate")).toBe(
				'Bearer realm="metrics"',
			);
			expect(await response.text()).not.toContain("tingbok_");
		}
	});

	it("answers the metrics as text with the token, and reports the build and the checks", async () => {
		state.metricsToken = "metrics-token-1";
		const response = await get("Bearer metrics-token-1");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"text/plain; version=0.0.4; charset=utf-8",
		);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const text = await response.text();
		expect(text).toContain('tingbok_build_info{version="9.9.9"} 1');
		expect(text).toContain("tingbok_ready 1");
		expect(text).toContain(
			'tingbok_readiness_check{check="storage",status="ok"} 1',
		);
		expect(text).not.toContain("metrics-token-1");
	});
});
