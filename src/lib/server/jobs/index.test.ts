import { parseOutboundPolicy } from "#lib/server/http/outbound-policy.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../config.ts";

const mocks = vi.hoisted(() => {
	const jobs = {
		start: vi.fn(async () => {}),
		enqueue: vi.fn(async () => "id"),
		health: vi.fn(async () => ({ queued: 2, active: 1, dead: 0 })),
		stop: vi.fn(async () => {}),
	};
	return {
		jobs,
		createJobs: vi.fn(() => jobs),
		installJobs: vi.fn(async () => {}),
		coreJobs: vi.fn(async () => [{ name: "core:test/job" }]),
		dbConnectionOptions: vi.fn((_db: unknown, purpose: string) => ({
			purpose,
		})),
		db: vi.fn(() => "app-pool"),
		backgroundRefreshJobs: vi.fn(async () => [{ name: "core:auth/test" }]),
		storageJobs: vi.fn(async () => [{ name: "storage:cleanup/test" }]),
		collabJobs: vi.fn(() => [{ name: "core:collab/compact" }]),
		indexerJobs: vi.fn(async () => [{ name: "core:indexer/index" }]),
		compileJobs: vi.fn(() => [{ name: "core:indexer/compile" }]),
		publishJobs: vi.fn(() => [{ name: "core:protocols/publish-recovery" }]),
		instanceIndexerDeps: vi.fn(async () => ({ marker: "indexer-deps" })),
		rateLimitJobs: vi.fn(async () => [{ name: "core:ratelimit/test" }]),
		outboxJobs: vi.fn(async () => [{ name: "core:outbox/test" }]),
		pluginDbJobs: vi.fn(async () => [{ name: "core:plugin-db/test" }]),
		rulesJobs: vi.fn(async () => [{ name: "core:rules/fire" }]),
		registerRuleHandlers: vi.fn(),
		registerWebhookDeps: vi.fn(),
		webhookJobs: vi.fn(async () => [{ name: "core:webhooks/deliver" }]),
		exportJobs: vi.fn(async () => [{ name: "core:export/run" }]),
		storage: vi.fn(() => "storage-client"),
		auth: vi.fn(() => "authentication"),
	};
});

vi.mock("./boss.ts", () => ({ createJobs: mocks.createJobs }));
vi.mock("./install.ts", () => ({ installJobs: mocks.installJobs }));
vi.mock("./core.ts", () => ({ coreJobs: mocks.coreJobs }));
vi.mock("../config.ts", () => ({
	dbConnectionOptions: mocks.dbConnectionOptions,
}));
vi.mock("../db/index.ts", () => ({ db: mocks.db }));
vi.mock("../auth/index.ts", () => ({ auth: mocks.auth }));
vi.mock("../storage/index.ts", () => ({ storage: mocks.storage }));
vi.mock("../storage/jobs.ts", () => ({ storageJobs: mocks.storageJobs }));
vi.mock("../export/index.ts", () => ({ exportRunDeps: "export-deps" }));
vi.mock("../export/jobs.ts", () => ({ exportJobs: mocks.exportJobs }));
vi.mock("../collab/compaction.ts", () => ({ collabJobs: mocks.collabJobs }));
vi.mock("../indexer/index.ts", () => ({
	indexerJobs: mocks.indexerJobs,
	instanceIndexerDeps: mocks.instanceIndexerDeps,
}));
vi.mock("../protocols/publish.ts", () => ({ publishJobs: mocks.publishJobs }));
vi.mock("../../plugin-runtime/instance.ts", () => ({
	hookEngine: { core: "core-hooks" },
}));
vi.mock("#lib/time/timezone.ts", () => ({ getTimezone: async () => "UTC" }));
vi.mock("../indexer/compile.ts", () => ({ compileJobs: mocks.compileJobs }));
vi.mock("../ratelimit/jobs.ts", () => ({ rateLimitJobs: mocks.rateLimitJobs }));
vi.mock("../outbox/jobs.ts", () => ({ outboxJobs: mocks.outboxJobs }));
vi.mock("../../plugin-runtime/db.ts", () => ({
	pluginDbJobs: mocks.pluginDbJobs,
}));
vi.mock("../rules/instance.ts", () => ({ instanceRulesDeps: "rules-deps" }));
vi.mock("../rules/jobs.ts", () => ({
	rulesJobs: mocks.rulesJobs,
	registerRuleHandlers: mocks.registerRuleHandlers,
}));
vi.mock("../webhooks/index.ts", () => ({
	registerWebhookDeps: mocks.registerWebhookDeps,
	webhookJobs: mocks.webhookJobs,
}));
vi.mock("../outbox/registry.ts", () => ({
	outboxHandlers: { marker: "handlers" },
}));
vi.mock("../auth/background-refresh.ts", () => ({
	backgroundRefreshJobs: mocks.backgroundRefreshJobs,
}));

const { checkJobs, DRAIN_TIMEOUT_MS, jobs, startJobs, stopJobs } =
	await import("./index.ts");

function config(mode: "all" | "only" | "disabled"): Config {
	return {
		db: { user: "tingbok", migrator: undefined },
		workers: { mode },
		storage: { marker: "storage" },
		auth: { groups: { backgroundRefreshIntervalSeconds: 14400 } },
		webhooks: { policy: parseOutboundPolicy("*") },
		publicUrl: "https://tingbok.example",
		settingsEncryptionKey: { reveal: () => new Uint8Array([1, 2, 3]) },
	} as unknown as Config;
}

const log = {
	fatal: vi.fn(),
	info: vi.fn(),
	error: vi.fn(),
	warn: vi.fn(),
};
const definitions = [{ name: "test:queue/job" }] as never;

beforeEach(async () => {
	vi.clearAllMocks();
	await stopJobs();
});

describe("startJobs", () => {
	it("installs the queue and starts it with workers on a working instance", async () => {
		await startJobs(config("all"), { definitions, log });
		expect(mocks.installJobs).toHaveBeenCalledWith(
			expect.anything(),
			definitions,
			log,
		);
		expect(mocks.createJobs).toHaveBeenCalledWith({
			connection: { purpose: "pool" },
			database: "app-pool",
			definitions,
			log,
		});
		expect(mocks.jobs.start).toHaveBeenCalledWith(true);
		expect(log.info).toHaveBeenCalledWith(
			{ mode: "all", jobs: ["test:queue/job"] },
			"Job workers started on this instance",
		);
		expect(jobs()).toBe(mocks.jobs);
	});

	it("gives the queue to a job that runs while the other workers still start, and is not ready yet", async () => {
		mocks.jobs.start.mockImplementationOnce(async () => {
			expect(jobs()).toBe(mocks.jobs);
			expect(await checkJobs()).toEqual({ status: "unknown" });
		});
		await startJobs(config("all"), { definitions, log });
		expect(mocks.jobs.start).toHaveResolved();
		expect((await checkJobs()).status).toBe("ok");
	});

	it("runs the workers on a jobs-only instance too", async () => {
		await startJobs(config("only"), { definitions, log });
		expect(mocks.jobs.start).toHaveBeenCalledWith(true);
	});

	it("starts without workers when they are disabled, and says so", async () => {
		await startJobs(config("disabled"), { definitions, log });
		expect(mocks.jobs.start).toHaveBeenCalledWith(false);
		expect(log.info).toHaveBeenCalledWith(
			{ mode: "disabled", jobs: ["test:queue/job"] },
			"Job workers are disabled on this instance; it enqueues jobs only",
		);
	});

	it("adds the jobs of the plugins that run, ahead of the core's, when none are given", async () => {
		const pluginJobs = [{ name: "fixture:one/job" }] as never;
		await startJobs(config("all"), { pluginJobs, log });
		expect(mocks.installJobs).toHaveBeenCalledWith(
			expect.anything(),
			[
				{ name: "fixture:one/job" },
				{ name: "core:test/job" },
				{ name: "core:ratelimit/test" },
				{ name: "core:outbox/test" },
				{ name: "core:plugin-db/test" },
				{ name: "core:webhooks/deliver" },
				{ name: "core:collab/compact" },
				{ name: "core:indexer/index" },
				{ name: "core:indexer/compile" },
				{ name: "core:protocols/publish-recovery" },
				{ name: "storage:cleanup/test" },
				{ name: "core:export/run" },
				{ name: "core:rules/fire" },
				{ name: "core:auth/test" },
			],
			log,
		);
	});

	it("takes the core jobs and the background group refresh when none are given", async () => {
		await startJobs(config("all"), { log });
		expect(mocks.coreJobs).toHaveBeenCalledWith(expect.anything(), { log });
		expect(mocks.backgroundRefreshJobs).toHaveBeenCalledWith({
			db: mocks.db,
			interval: expect.objectContaining({ seconds: 14400 }),
			jobs: expect.any(Function),
			auth: mocks.auth,
		});
		expect(mocks.indexerJobs).toHaveBeenCalledWith(
			{ marker: "indexer-deps" },
			expect.any(Function),
		);
		// The indexer takes the instance's queue lazily, when its scheduled job runs.
		const lazyJobs = (
			mocks.indexerJobs.mock.calls as unknown as [unknown, () => unknown][]
		)[0]![1];
		expect(lazyJobs()).toBe(mocks.jobs);
		expect(mocks.rateLimitJobs).toHaveBeenCalledWith({ database: "app-pool" });
		expect(mocks.rulesJobs).toHaveBeenCalled();
		// The exports resolve their dependencies when a job runs.
		expect(mocks.exportJobs).toHaveBeenCalledWith("export-deps");
		expect(mocks.registerRuleHandlers).toHaveBeenCalledWith(
			expect.any(Function),
		);
		// The webhooks' dependencies are wired from the same instance, resolved when they run.
		const [getWebhookDeps] = mocks.registerWebhookDeps.mock.calls.at(
			-1,
		) as unknown as [() => Record<string, unknown>];
		const webhookDeps = getWebhookDeps();
		expect(webhookDeps).toMatchObject({
			database: "app-pool",
			jobs: mocks.jobs,
			hooks: "core-hooks",
			policy: parseOutboundPolicy("*"),
			publicUrl: "https://tingbok.example",
		});
		expect((webhookDeps.clock as () => Temporal.Instant)()).toBeInstanceOf(
			Temporal.Instant,
		);
		expect(mocks.outboxJobs).toHaveBeenCalledWith({
			database: "app-pool",
			handlers: { marker: "handlers" },
			jobs: expect.any(Function),
			log,
		});
		expect(mocks.storageJobs).toHaveBeenCalledWith({
			database: "app-pool",
			storage: "storage-client",
			config: { marker: "storage" },
			log,
		});
		expect(mocks.installJobs).toHaveBeenCalledWith(
			expect.anything(),
			[
				{ name: "core:test/job" },
				{ name: "core:ratelimit/test" },
				{ name: "core:outbox/test" },
				{ name: "core:plugin-db/test" },
				{ name: "core:webhooks/deliver" },
				{ name: "core:collab/compact" },
				{ name: "core:indexer/index" },
				{ name: "core:indexer/compile" },
				{ name: "core:protocols/publish-recovery" },
				{ name: "storage:cleanup/test" },
				{ name: "core:export/run" },
				{ name: "core:rules/fire" },
				{ name: "core:auth/test" },
			],
			log,
		);
	});

	it("logs why and exits with code 1 when the queue cannot be installed", async () => {
		const failure = new Error("permission denied");
		mocks.installJobs.mockRejectedValueOnce(failure);
		const exit = vi.fn((code: number) => {
			throw new Error(`exit ${code}`);
		});
		await expect(
			startJobs(config("all"), { definitions, exit, log }),
		).rejects.toThrow("exit 1");
		expect(log.fatal).toHaveBeenCalledWith(
			{ err: failure },
			"Could not install the job queue; check that the migrating login can create its schema",
		);
		expect(mocks.createJobs).not.toHaveBeenCalled();
	});
});

describe("jobs", () => {
	it("refuses before the queue started", () => {
		expect(() => jobs()).toThrow("used before startJobs()");
	});
});

describe("checkJobs", () => {
	it("is unknown before the queue started", async () => {
		expect(await checkJobs()).toEqual({ status: "unknown" });
	});

	it("reports the queue's counts once it answers", async () => {
		await startJobs(config("all"), { definitions, log });
		expect(await checkJobs()).toEqual({
			status: "ok",
			queued: 2,
			active: 1,
			dead: 0,
		});
	});

	it("fails when the queue does not answer", async () => {
		await startJobs(config("all"), { definitions, log });
		mocks.jobs.health.mockRejectedValueOnce(new Error("connection lost"));
		expect(await checkJobs()).toEqual({ status: "fail" });
	});
});

describe("stopJobs", () => {
	it("drains the queue with the drain timeout and forgets it", async () => {
		await startJobs(config("all"), { definitions, log });
		await stopJobs();
		expect(mocks.jobs.stop).toHaveBeenCalledWith(DRAIN_TIMEOUT_MS);
		expect(await checkJobs()).toEqual({ status: "unknown" });
	});

	it("does nothing when the queue never started", async () => {
		await stopJobs();
		expect(mocks.jobs.stop).not.toHaveBeenCalled();
	});
});

describe("the rules' jobs", () => {
	it("get the instance's dependencies, and the outbox handler its queue, when they run", async () => {
		await startJobs(config("all"), { log });
		expect(mocks.rulesJobs).toHaveBeenLastCalledWith("rules-deps");
		const [lazyJobs] = mocks.registerRuleHandlers.mock.calls.at(
			-1,
		) as unknown as [() => unknown];
		expect(lazyJobs()).toBe(mocks.jobs);
	});
});
