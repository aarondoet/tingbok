import { beforeEach, describe, expect, it, vi } from "vitest";

const registrations = vi.hoisted(() => ({ activeRoutes: vi.fn(() => []) }));
const verifyApiToken = vi.hoisted(() =>
	vi.fn(async () => ({ kind: "refused" })),
);
const rateLimit = vi.hoisted(() => vi.fn(async () => ({ allowed: true })));
const loadPolicy = vi.hoisted(() => vi.fn(async () => "policy"));
const protocolAccessDeps = vi.hoisted(() => vi.fn(() => ({ database: "db" })));
const sameDateProtocols = vi.hoisted(() => vi.fn(async () => []));

const appendToAgendaItem = vi.hoisted(() =>
	vi.fn(async () => ({ anchor: "one" })),
);
const notifyOpenRooms = vi.hoisted(() => vi.fn());
const instancePublishDeps = vi.hoisted(() => vi.fn());
const publishProtocol = vi.hoisted(() => vi.fn(async () => {}));
const liveSyntaxRegistry = vi.hoisted(() => vi.fn(() => "registry"));

const hookRun = vi.hoisted(() => vi.fn(async () => [[{ name: "anna" }]]));
const hookAnswers = vi.hoisted(() =>
	vi.fn(async (): Promise<{ owner: string; value: unknown }[]> => []),
);
const lintDirectoryFrom = vi.hoisted(() =>
	vi.fn(async (run: (point: string, payload: object) => Promise<unknown>) => {
		await run("lint.directory", {});
		return [{ name: "anna" }];
	}),
);

vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	registrations,
	verifyApiToken,
	hookEngine: { core: { run: hookRun }, answers: hookAnswers },
}));
vi.mock("#lib/plugin-runtime/directory.ts", () => ({ lintDirectoryFrom }));
vi.mock("../ratelimit/index.ts", () => ({ rateLimit }));
vi.mock("../permissions/index.ts", () => ({ loadPolicy }));
vi.mock("../protocol-access/index.ts", () => ({ protocolAccessDeps }));
vi.mock("../protocol-access/access.ts", () => ({ sameDateProtocols }));
vi.mock("../protocol-access/append.ts", () => ({ appendToAgendaItem }));
vi.mock("../collab/index.ts", () => ({
	appendUpdateIn: "append-in",
	notifyOpenRooms,
}));
vi.mock("../db/index.ts", () => ({ db: () => "db" }));
vi.mock("../protocols/publish-instance.ts", () => ({ instancePublishDeps }));
vi.mock("#lib/plugin-runtime/syntax.ts", () => ({ liveSyntaxRegistry }));
vi.mock("../protocols/publish.ts", () => ({ publishProtocol }));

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
		// So are the IDs that the plugins know, as this reader may see them.
		hookAnswers.mockResolvedValueOnce([
			{ owner: "builtin:todos", value: { namespace: "T", occurrences: [] } },
		]);
		expect(
			await env.items("p1", { kind: "token", id: "key-1" } as never),
		).toEqual({
			data: {},
			knownNamespaces: ["T"],
			earlierOccurrences: [],
			sameDate: [],
		});
		// The dates of the other protocols of the type are read for this reader, through the policy.
		expect(sameDateProtocols).toHaveBeenLastCalledWith(
			"db",
			"policy",
			{ kind: "token", id: "key-1" },
			"p1",
		);
		expect(hookAnswers).toHaveBeenLastCalledWith("lint.occurrences", {
			protocolId: "p1",
			actor: { kind: "token", id: "key-1" },
		});
		await env.items("p1", { kind: "system" } as never);
		expect(hookAnswers).toHaveBeenLastCalledWith("lint.occurrences", {
			protocolId: "p1",
			actor: { kind: "system" },
		});
	});

	it("runs the writes through their owning modules, with the instance's database, syntax and rooms", async () => {
		const env = apiEnv();
		const actor = { kind: "token", id: "key-1", scopes: new Set() } as never;
		expect(
			await env.writes.appendToItem({
				protocolId: "p1",
				anchor: "one",
				markdown: "Text.",
				actor,
			}),
		).toEqual({ anchor: "one" });
		expect(appendToAgendaItem).toHaveBeenCalledWith(
			{
				database: "db",
				loadPolicy,
				registry: liveSyntaxRegistry,
				appendIn: "append-in",
				afterCommit: notifyOpenRooms,
			},
			{ protocolId: "p1", anchor: "one", markdown: "Text.", actor },
		);
		// The publish flow gets the instance's publish dependencies for the request's locale.
		instancePublishDeps.mockResolvedValueOnce({ publish: true });
		await env.writes.publish({
			protocolId: "p1",
			version: 1,
			actor,
			auditRequest: { ip: "203.0.113.1" },
			locale: "de",
		});
		expect(instancePublishDeps).toHaveBeenCalledWith("de");
		expect(publishProtocol).toHaveBeenCalledWith(
			{ publish: true },
			"p1",
			expect.objectContaining({
				actor: { kind: "token", id: "key-1" },
				expectedVersion: 1,
			}),
		);
	});
});
