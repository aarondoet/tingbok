import { beforeEach, describe, expect, it, vi } from "vitest";

const registrations = vi.hoisted(() => ({ activeRoutes: vi.fn(() => []) }));
const verifyApiToken = vi.hoisted(() =>
	vi.fn(async () => ({ kind: "refused" })),
);
const rateLimit = vi.hoisted(() => vi.fn(async () => ({ allowed: true })));
const loadPolicy = vi.hoisted(() => vi.fn(async () => "policy"));
const protocolAccessDeps = vi.hoisted(() => vi.fn(() => ({ database: "db" })));

const hookRun = vi.hoisted(() => vi.fn(async () => [[{ name: "anna" }]]));
const lintDirectoryFrom = vi.hoisted(() =>
	vi.fn(async (run: (point: string, payload: object) => Promise<unknown>) => {
		await run("lint.directory", {});
		return [{ name: "anna" }];
	}),
);

vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	registrations,
	verifyApiToken,
	hookEngine: { core: { run: hookRun } },
}));
vi.mock("#lib/plugin-runtime/directory.ts", () => ({ lintDirectoryFrom }));
vi.mock("../ratelimit/index.ts", () => ({ rateLimit }));
vi.mock("../permissions/index.ts", () => ({ loadPolicy }));
vi.mock("../protocol-access/index.ts", () => ({ protocolAccessDeps }));

import { API_VERSION, apiDocument, apiEnv } from "./instance.ts";

describe("the API wired to the instance", () => {
	beforeEach(() => vi.clearAllMocks());

	it("documents the core operations and the active plugin routes at the API version", () => {
		const document = apiDocument() as {
			openapi: string;
			info: { version: string };
			paths: Record<string, unknown>;
		};
		expect(document.openapi).toBe("3.1.0");
		expect(document.info.version).toBe(API_VERSION);
		expect(Object.keys(document.paths)).toContain("/api/v1/meeting-types");
		expect(registrations.activeRoutes).toHaveBeenCalled();
	});

	it("runs the router with the instance's database, policy, keys and limiter", async () => {
		const env = apiEnv();
		expect(env.deps).toEqual({ database: "db" });
		expect(await env.loadPolicy()).toBe("policy");
		await env.verifyKey("tbk_secret", { ip: "203.0.113.1" });
		expect(verifyApiToken).toHaveBeenCalledWith("tbk_secret", {
			ip: "203.0.113.1",
		});
		await env.limit({ key: "api-ip:x", limit: 1, windowSeconds: 60 });
		expect(rateLimit).toHaveBeenCalledWith({
			key: "api-ip:x",
			limit: 1,
			windowSeconds: 60,
		});
		expect(env.document()).toMatchObject({ openapi: "3.1.0" });
		expect(env.operations.length).toBeGreaterThan(0);
		// The directory is asked from the core hooks, only when an operation needs it.
		expect(await env.directory()).toEqual([{ name: "anna" }]);
		expect(hookRun).toHaveBeenCalledWith("lint.directory", {});
	});
});
