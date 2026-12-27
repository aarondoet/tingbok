import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { registeredUpgradeHandler } from "../server/upgrade.ts";
import { registeredLifecycle } from "../server/lifecycle.ts";
import { handleError as typedErrors } from "#lib/server/errors.ts";
import { handleRequests } from "#lib/server/requests.ts";
import { handleSeo } from "#lib/server/seo/handle.ts";
import { handleSecurityHeaders } from "#lib/server/http/security-headers.ts";
import { handleConditional } from "#lib/server/seo/etag.ts";
import { handle, handleError, init } from "./hooks.server.ts";

const config = { marker: "config", workers: { mode: "all" } };
const startup = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/startup.ts", () => ({ startup }));
const startDatabase = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/db/index.ts", () => ({ startDatabase }));
const startBus = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/bus/index.ts", () => ({ startBus }));
const startCollab = vi.hoisted(() => vi.fn());
const startLive = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/live/index.ts", () => ({
	startLive,
	handleLiveUpgrade: () => false,
}));
vi.mock("#lib/server/collab/index.ts", () => ({
	startCollab,
	handleCollabUpgrade: () => false,
}));
const startJobs = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/jobs/index.ts", () => ({ startJobs }));
const startStorage = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/storage/index.ts", () => ({ startStorage }));
const drain = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/shutdown.ts", () => ({ drain }));
const startAuth = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({ startAuth }));
const startPermissions = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/permissions/index.ts", () => ({ startPermissions }));
const startPluginActivation = vi.hoisted(() => vi.fn());
const startPluginServers = vi.hoisted(() => vi.fn());
const startFirstBoot = vi.hoisted(() => vi.fn());
const handleActivation = vi.hoisted(() => vi.fn());
vi.mock("#lib/plugin-runtime/live.ts", () => ({
	startFirstBoot,
	startPluginActivation,
	startPluginServers,
	handleActivation,
}));
const handleAuth = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/handle.ts", () => ({ handleAuth }));
const provideRequestContext = vi.hoisted(() => vi.fn());
const handleLocale = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/i18n.ts", () => ({ provideRequestContext, handleLocale }));
vi.mock("@sveltejs/kit/hooks", () => ({
	sequence: (...handlers: unknown[]) => handlers,
}));

describe("init", () => {
	it("validates the configuration, migrates and opens the database, starts the job queue, authentication and the permissions, then registers the upgrade handler, which declines when no collaboration server runs", async () => {
		startup.mockReturnValue(config);
		await init();
		expect(startup).toHaveBeenCalledOnce();
		expect(startDatabase).toHaveBeenCalledWith(config);
		expect(startBus).toHaveBeenCalledWith(config);
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startBus.mock.invocationCallOrder[0]!,
		);
		expect(startBus.mock.invocationCallOrder[0]).toBeLessThan(
			startPermissions.mock.invocationCallOrder[0]!,
		);
		expect(startStorage).toHaveBeenCalledWith(config);
		expect(startJobs).toHaveBeenCalledWith(config, {
			pluginJobs: expect.any(Array),
		});
		expect(startPluginServers).toHaveBeenCalledOnce();
		expect(startPluginServers.mock.invocationCallOrder[0]!).toBeLessThan(
			startJobs.mock.invocationCallOrder[0]!,
		);
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startJobs.mock.invocationCallOrder[0]!,
		);
		expect(startAuth).toHaveBeenCalledWith(config);
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startAuth.mock.invocationCallOrder[0]!,
		);
		expect(startPermissions).toHaveBeenCalledWith(config, {
			check: expect.any(Function),
		});
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startPermissions.mock.invocationCallOrder[0]!,
		);
		expect(startPluginActivation).toHaveBeenCalledOnce();
		expect(startCollab).toHaveBeenCalledWith(config);
		expect(startLive).toHaveBeenCalledWith(config);
		expect(startPermissions.mock.invocationCallOrder[0]).toBeLessThan(
			startCollab.mock.invocationCallOrder[0]!,
		);
		expect(startCollab.mock.invocationCallOrder[0]).toBeLessThan(
			startPluginActivation.mock.invocationCallOrder[0]!,
		);
		expect(startPermissions.mock.invocationCallOrder[0]).toBeLessThan(
			startPluginActivation.mock.invocationCallOrder[0]!,
		);
		// The first boot enables plugins through the activation, so it runs after it.
		expect(startFirstBoot).toHaveBeenCalledOnce();
		expect(startPluginActivation.mock.invocationCallOrder[0]).toBeLessThan(
			startFirstBoot.mock.invocationCallOrder[0]!,
		);
		expect(provideRequestContext).toHaveBeenCalledOnce();
		const upgrade = registeredUpgradeHandler();
		expect(upgrade).toBeTypeOf("function");
		expect(
			upgrade!({} as IncomingMessage, {} as Duplex, Buffer.alloc(0), undefined),
		).toBe(false);
	});

	it("lets the server listen unless the instance only runs jobs, and drains through the shutdown steps", async () => {
		startup.mockReturnValue({ ...config, workers: { mode: "all" } });
		await init();
		expect(registeredLifecycle()!.listen).toBe(true);
		startup.mockReturnValue({ ...config, workers: { mode: "only" } });
		await init();
		expect(registeredLifecycle()!.listen).toBe(false);
		drain.mockResolvedValueOnce(undefined);
		await registeredLifecycle()!.shutdown();
		expect(drain).toHaveBeenCalledOnce();
	});
});

describe("handle", () => {
	it("sets the secure headers first and loads the session before the locale strategy reads the user's language", () => {
		expect(handle).toEqual([
			handleSecurityHeaders,
			handleConditional,
			handleRequests,
			handleSeo,
			handleActivation,
			expect.any(Function),
			handleAuth,
			handleLocale,
		]);
	});

	it("checks where a form post comes from before the session is loaded, but not in development", async () => {
		const post = {
			event: {
				request: new Request("https://app.example/x", { method: "POST" }),
				url: new URL("https://app.example/x"),
				route: { id: "/x" },
				params: {},
			},
			resolve: async () => new Response("answered"),
		};
		const checkOf = (hooks: typeof handle) =>
			(hooks as unknown as (typeof handle)[])[5]!;
		expect((await checkOf(handle)(post as never)).status).toBe(200);
		vi.stubEnv("DEV", false);
		vi.resetModules();
		try {
			const check = checkOf((await import("./hooks.server.ts")).handle);
			expect((await check(post as never)).status).toBe(403);
			// A plugin's path that no route answers is refused like any other.
			const toPlugin = {
				...post,
				event: {
					...post.event,
					route: { id: "/api/v1/plugins/[...path]" },
					params: { path: "builtin/none/hook" },
				},
			};
			expect((await check(toPlugin as never)).status).toBe(403);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe("handleError", () => {
	it("is the typed-error hook", () => {
		expect(handleError).toBe(typedErrors);
	});
});

describe("the development reload hook", () => {
	const key = Symbol.for("tingbok.dev.reload");
	const published = () =>
		(globalThis as Record<symbol, unknown>)[key] !== undefined;

	it("is installed when the app runs in development", async () => {
		delete (globalThis as Record<symbol, unknown>)[key];
		startup.mockReturnValue(config);
		await init();
		expect(published()).toBe(true);
	});

	it("is not installed outside development", async () => {
		delete (globalThis as Record<symbol, unknown>)[key];
		vi.stubEnv("DEV", false);
		try {
			startup.mockReturnValue(config);
			await init();
			expect(published()).toBe(false);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});
