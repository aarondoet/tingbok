import { beforeEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";

const registry = vi.hoisted(() => ({
	get: vi.fn(),
	register: vi.fn(),
}));
vi.mock("../outbox/index.ts", () => ({ outboxHandlers: registry }));

const engine = vi.hoisted(() => ({
	fireRule: vi.fn(async () => "fired"),
	scheduleProtocol: vi.fn(async () => 1),
	reconcileAll: vi.fn(async () => 0),
}));
vi.mock("./engine.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("./engine.ts")>()),
	fireRule: engine.fireRule,
	scheduleProtocol: engine.scheduleProtocol,
	reconcileAll: engine.reconcileAll,
}));

import {
	RECONCILE_CRON,
	registerRuleHandlers,
	RULES_SCHEDULE_HANDLER,
	rulesJobs,
	rulesScheduleHandler,
} from "./jobs.ts";
import {
	FIRE_JOB,
	RECONCILE_JOB,
	RECONCILE_PROTOCOL_JOB,
	type RulesDeps,
} from "./engine.ts";

const deps = { marker: true } as unknown as RulesDeps;
const enqueue = vi.fn(async () => "id" as string | null);
const jobs = () => ({ enqueue });

beforeEach(() => {
	vi.clearAllMocks();
});

describe("the rules jobs", () => {
	it("defines the fire job (keyed), the per-protocol reconcile (keyed) and the periodic reconcile", async () => {
		const definitions = await rulesJobs(() => deps);
		expect(definitions.map((job) => job.name)).toEqual([
			FIRE_JOB,
			RECONCILE_PROTOCOL_JOB,
			RECONCILE_JOB,
		]);
		expect(definitions[0]!.keyed).toBe(true);
		expect(definitions[1]!.keyed).toBe(true);
		expect(definitions[2]!.schedule).toEqual({
			cron: RECONCILE_CRON,
			tz: expect.any(String),
		});
		expect(RECONCILE_CRON).toBe("*/5 * * * *");
	});

	it("hands each job its data and the dependencies, read when the job runs", async () => {
		const get = vi.fn(() => deps);
		const [fire, perProtocol, periodic] = await rulesJobs(get);
		await fire!.handler(
			{ protocolId: "p", ruleId: "r", at: "2027-03-28T09:00:00Z" },
			{ id: "1", attempt: 0 },
		);
		expect(engine.fireRule).toHaveBeenCalledWith(deps, {
			protocolId: "p",
			ruleId: "r",
			at: "2027-03-28T09:00:00Z",
		});
		await perProtocol!.handler({ protocolId: "p" }, { id: "2", attempt: 0 });
		expect(engine.scheduleProtocol).toHaveBeenCalledWith(deps, "p");
		await periodic!.handler({}, { id: "3", attempt: 0 });
		expect(engine.reconcileAll).toHaveBeenCalledWith(deps);
		expect(get).toHaveBeenCalledTimes(3);
	});
});

describe("the outbox handler that starts a protocol's rules", () => {
	it("listens to everything about a protocol that times its rules", () => {
		const handler = rulesScheduleHandler(jobs);
		expect(handler.name).toBe(RULES_SCHEDULE_HANDLER);
		expect(handler.events).toEqual([
			"core:protocol.create",
			"core:protocol.update-meta",
			"core:protocol.status-change",
			"core:protocol.publish",
			"core:agenda.lock",
		]);
	});

	it("queues the protocol's reconcile once, keyed by the protocol", async () => {
		const handler = rulesScheduleHandler(jobs);
		await handler.handle(
			{
				id: "e",
				name: "core:protocol.create",
				payload: { protocolId: "p-1" },
				createdAt: Temporal.Instant.from("2027-03-01T09:00:00Z"),
			},
			{ attempt: 0 } as never,
		);
		expect(enqueue).toHaveBeenCalledWith(
			RECONCILE_PROTOCOL_JOB,
			{ protocolId: "p-1" },
			{ singletonKey: "p-1" },
		);
	});
});

describe("registering the rules' outbox handler", () => {
	it("registers it once", () => {
		registry.get.mockReturnValueOnce(undefined);
		registerRuleHandlers(jobs);
		expect(registry.register).toHaveBeenCalledTimes(1);
		expect(registry.register.mock.calls[0]![0]).toMatchObject({
			name: RULES_SCHEDULE_HANDLER,
		});
	});

	it("does nothing when it is already registered", () => {
		registry.get.mockReturnValueOnce({ name: RULES_SCHEDULE_HANDLER });
		registerRuleHandlers(jobs);
		expect(registry.register).not.toHaveBeenCalled();
	});
});
