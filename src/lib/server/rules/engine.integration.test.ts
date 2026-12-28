import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { HookAbort } from "@tingbok/plugin-sdk";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { createMeetingType } from "../meeting-types/admin.ts";
import { auditAgendaLocked } from "../audit/core.ts";
import type { CoreHooks } from "../hook-points.ts";
import {
	FIRE_JOB,
	fireRule,
	reconcileAll,
	recordOccasion,
	type RulesDeps,
	scheduleProtocol,
} from "./engine.ts";

// The queue is not started in tests: the outbox's emit reads it, so it is replaced by a recorder.
const queue = vi.hoisted(() => ({
	enqueue: vi.fn<(...args: unknown[]) => Promise<string | null>>(
		async () => "job",
	),
}));
vi.mock("../jobs/index.ts", () => ({ jobs: () => queue }));

// No bundled plugin declares a trigger, so the catalogue gets two of a sample plugin.
const QUORUM = "example:quorum/reached";
vi.mock("#lib/rules/catalogue.ts", async (original) => {
	const catalogue = await original<typeof import("#lib/rules/catalogue.ts")>();
	const own = {
		config: v.object({ least: v.optional(v.number()) }),
		owner: "example:quorum" as const,
	};
	return {
		...catalogue,
		ruleTrigger: (id: string) =>
			id.startsWith("example:quorum/") ? own : catalogue.ruleTrigger(id),
	};
});

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
const actor = {
	kind: "user" as const,
	id: "00000000-0000-4000-8000-0000000000a1",
};
const request = { ip: "192.0.2.1", userAgent: "Vitest" };

beforeAll(() => {
	startPermissions(config, { database: db, bus: undefined });
});
afterAll(async () => {
	stopPermissions();
	await close();
});

/** The clock the test moves. */
let now = Temporal.Instant.from("2027-03-01T09:00:00Z");
let slugs = 0;

/** A recorder of the enqueued jobs that dedupes on the singleton key, as the stately queue does. */
let keys = new Set<string>();
beforeEach(() => {
	keys = new Set();
	queue.enqueue.mockReset();
	// The data is not needed to dedupe; the singleton key is.
	queue.enqueue.mockImplementation(async (...args: unknown[]) => {
		const [name, , options] = args;
		const key = (options as { singletonKey?: string } | undefined)
			?.singletonKey;
		if (key !== undefined) {
			if (keys.has(key)) return null;
			keys.add(key);
		}
		return name === FIRE_JOB ? `fire-${key}` : "job";
	});
});

const noHooks = {
	run: async (_point: unknown, payload: unknown, options?: { tx?: unknown }) =>
		options?.tx === undefined ? payload : undefined,
} as CoreHooks;

/** Hooks that veto one point before it runs (the `before` mode). */
const veto = (point: string): CoreHooks =>
	({
		run: async (
			name: unknown,
			payload: unknown,
			options?: { tx?: unknown },
		) => {
			if (name === point && options?.tx === undefined) {
				throw new HookAbort(
					Object.assign(() => "Vetoed", { key: "rules_test_veto" }) as never,
				);
			}
			return options?.tx === undefined ? payload : undefined;
		},
	}) as CoreHooks;

const makeDeps = (overrides: Partial<RulesDeps> = {}): RulesDeps => ({
	database: db,
	hooks: noHooks,
	jobs: queue as unknown as RulesDeps["jobs"],
	clock: () => now,
	zone: async () => "Europe/Berlin",
	running: () => true,
	...overrides,
});

const RULE = {
	id: "lock-before",
	trigger: { kind: "before-start", offset: "PT1H" },
	action: { id: "core/lock-agenda", config: {} },
	enabled: true,
};

/** A type with the given rules, and a protocol of it that starts at `start`. */
async function setup({
	rules = [RULE],
	start = "2027-03-28T12:00",
	dateOnly = false,
}: { rules?: unknown[]; start?: string | null; dateOnly?: boolean } = {}) {
	slugs += 1;
	const typeId = await db.transaction((tx) =>
		createMeetingType(
			tx,
			{ name: `Board ${slugs}`, shortName: `B${slugs}` },
			"en",
			{ hooks: noHooks, actor, request },
		),
	);
	await db.update(meetingType).set({ rules }).where(eq(meetingType.id, typeId));
	const [row] = await db
		.insert(protocol)
		.values({
			slug: `b${slugs}-2027-03-28`,
			typeId,
			status: "planned",
			startsAtLocal: start === null ? null : Temporal.PlainDateTime.from(start),
			dateOnly,
		})
		.returning({ id: protocol.id });
	return { typeId, protocolId: row!.id };
}

const agendaLockedAt = async (protocolId: string) =>
	(await db.query.protocol.findFirst({
		columns: { agendaLockedAt: true },
		where: { id: protocolId },
	}))!.agendaLockedAt;

const runsOf = (protocolId: string) =>
	db.query.ruleRun.findMany({ where: { protocolId } });

/** The arguments of the most recent enqueue. */
const lastEnqueue = () =>
	queue.enqueue.mock.calls.at(-1) as unknown as [
		string,
		Record<string, unknown>,
		{ delay: Temporal.Duration; singletonKey: string } | undefined,
	];

describe("scheduling a protocol's rules", () => {
	it("queues one fire job at the offset before the start, and not twice", async () => {
		const { protocolId } = await setup();
		const deps = makeDeps();
		expect(await scheduleProtocol(deps, protocolId)).toBe(1);
		const [name, data, options] = lastEnqueue();
		expect(name).toBe(FIRE_JOB);
		expect(data).toEqual({
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		});
		expect(options!.singletonKey).toBe(
			`${protocolId}/lock-before/2027-03-28T09:00:00Z`,
		);
		expect(options!.delay.total({ unit: "seconds" })).toBe(
			Temporal.Instant.from("2027-03-28T09:00:00Z")
				.since(Temporal.Instant.from("2027-03-01T09:00:00Z"))
				.total({ unit: "seconds" }),
		);
		// The same instant is already queued: nothing new is counted.
		expect(await scheduleProtocol(deps, protocolId)).toBe(0);
	});

	it("reschedules when the protocol's date changes; the old instant's job finds itself stale", async () => {
		const { protocolId } = await setup();
		const deps = makeDeps();
		await scheduleProtocol(deps, protocolId);
		await db
			.update(protocol)
			.set({ startsAtLocal: Temporal.PlainDateTime.from("2027-03-29T12:00") })
			.where(eq(protocol.id, protocolId));
		expect(await scheduleProtocol(deps, protocolId)).toBe(1);
		expect(lastEnqueue()[1]).toMatchObject({ at: "2027-03-29T09:00:00Z" });
		const old = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(deps, old)).toBe("stale");
		expect(await agendaLockedAt(protocolId)).toBeNull();
	});

	it("queues a late rule at once while the meeting is ahead, and not once its start has passed", async () => {
		const week = { ...RULE, trigger: { kind: "before-start", offset: "P7D" } };
		const { protocolId } = await setup({ rules: [week] });
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-21T11:00:00Z",
		};
		const overdue = makeDeps({
			clock: () => Temporal.Instant.from("2027-03-25T09:00:00Z"),
		});
		expect(await scheduleProtocol(overdue, protocolId)).toBe(1);
		expect(lastEnqueue()[2]!.delay.total({ unit: "seconds" })).toBe(0);

		keys.clear();
		const over = makeDeps({
			clock: () => Temporal.Instant.from("2027-03-28T10:00:00Z"),
		});
		expect(await scheduleProtocol(over, protocolId)).toBe(0);
		// A job that waited until then does nothing either.
		expect(await fireRule(over, data)).toBe("stale");
		expect(await agendaLockedAt(protocolId)).toBeNull();
		expect(await fireRule(overdue, data)).toBe("fired");
		expect(await agendaLockedAt(protocolId)).not.toBeNull();
	});

	it("queues a rule after the start once somebody started the meeting", async () => {
		const after = { ...RULE, trigger: { kind: "after-start", offset: "PT2H" } };
		const { protocolId } = await setup({ rules: [after] });
		const deps = makeDeps();
		expect(await scheduleProtocol(deps, protocolId)).toBe(0);
		await db
			.update(protocol)
			.set({ status: "in-progress" })
			.where(eq(protocol.id, protocolId));
		expect(await scheduleProtocol(deps, protocolId)).toBe(1);
		expect(lastEnqueue()[1]).toMatchObject({ at: "2027-03-28T12:00:00Z" });
	});

	it("reschedules when the zone the protocol resolves to changes", async () => {
		const { protocolId } = await setup();
		await scheduleProtocol(
			makeDeps({ zone: async () => "Europe/Berlin" }),
			protocolId,
		);
		// 12:00 in UTC is 13:00 in Berlin, which is two hours later than 10:00 UTC in summer time.
		await scheduleProtocol(makeDeps({ zone: async () => "UTC" }), protocolId);
		expect(lastEnqueue()[1]).toMatchObject({ at: "2027-03-28T11:00:00Z" });
	});

	it("does not schedule a fired rule again, nor a protocol without a start", async () => {
		const fired = await setup();
		const deps = makeDeps();
		await scheduleProtocol(deps, fired.protocolId);
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId: fired.protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(deps, data)).toBe("fired");
		queue.enqueue.mockClear();
		expect(await scheduleProtocol(deps, fired.protocolId)).toBe(0);
		expect(queue.enqueue).not.toHaveBeenCalled();

		const unindexed = await setup({ start: null });
		expect(await scheduleProtocol(deps, unindexed.protocolId)).toBe(0);
	});

	it("uses the type's default start for a date-only protocol, and skips it without one", async () => {
		const withDefault = await setup({
			start: "2027-03-28T00:00",
			dateOnly: true,
		});
		await db
			.update(meetingType)
			.set({ defaultStartTime: Temporal.PlainTime.from("18:00") })
			.where(eq(meetingType.id, withDefault.typeId));
		await scheduleProtocol(makeDeps(), withDefault.protocolId);
		expect(lastEnqueue()[1]).toMatchObject({ at: "2027-03-28T15:00:00Z" });

		const without = await setup({
			start: "2027-03-28T00:00",
			dateOnly: true,
		});
		expect(await scheduleProtocol(makeDeps(), without.protocolId)).toBe(0);
	});

	it("ignores disabled rules, unknown actions and invalid configs (logged, not run)", async () => {
		const warn = vi.fn();
		const { protocolId } = await setup({
			rules: [
				{ ...RULE, id: "off", enabled: false },
				{
					...RULE,
					id: "unknown",
					action: { id: "plugin:none/nothing", config: {} },
				},
				{
					...RULE,
					id: "config",
					action: { id: "core/lock-agenda", config: "not-an-object" },
				},
				RULE,
			],
		});
		expect(
			await scheduleProtocol(makeDeps({ log: { warn } }), protocolId),
		).toBe(1);
		expect(lastEnqueue()[1]).toMatchObject({ ruleId: "lock-before" });
		expect(warn).toHaveBeenCalledTimes(2);
	});

	it("logs stored rules that do not parse and schedules nothing", async () => {
		const warn = vi.fn();
		const { protocolId } = await setup({ rules: [{ nonsense: true }] });
		expect(
			await scheduleProtocol(makeDeps({ log: { warn } }), protocolId),
		).toBe(0);
		expect(warn).toHaveBeenCalledWith(
			{},
			"A stored rule does not parse and is not run",
		);
	});

	it("does nothing for an unknown protocol or a type without rules", async () => {
		expect(
			await scheduleProtocol(
				makeDeps(),
				"00000000-0000-4000-8000-00000000ffff",
			),
		).toBe(0);
		const { protocolId } = await setup({ rules: [] });
		expect(await scheduleProtocol(makeDeps(), protocolId)).toBe(0);
	});

	it("queues a reconcile of each protocol of a type with enabled rules, and no others", async () => {
		const withRules = await setup();
		const withoutRules = await setup({ rules: [] });
		await reconcileAll(makeDeps());
		const queued = queue.enqueue.mock.calls.map(
			(call) => (call[1] as { protocolId: string }).protocolId,
		);
		expect(queued).toContain(withRules.protocolId);
		expect(queued).not.toContain(withoutRules.protocolId);
	});

	it("queues nothing when no type has an enabled rule", async () => {
		const stub = {
			query: {
				meetingType: {
					findMany: async () => [{ id: "t", rules: [] }],
				},
				protocol: { findMany: async () => [] },
			},
		} as unknown as RulesDeps["database"];
		expect(await reconcileAll(makeDeps({ database: stub }))).toBe(0);
		expect(queue.enqueue).not.toHaveBeenCalled();
	});
});

describe("an after-lock rule", () => {
	const AFTER_LOCK = {
		id: "notice",
		trigger: { kind: "after-lock", offset: "PT30M" },
		action: { id: "core/lock-agenda", config: {} },
		enabled: true,
	};

	it("is queued once the agenda is locked, at the lock plus its offset, and fires then", async () => {
		const { protocolId } = await setup({ rules: [RULE, AFTER_LOCK] });
		const deps = makeDeps();
		now = Temporal.Instant.from("2027-03-28T08:00:00Z");
		// Before the lock the after-lock rule has no instant, so only the lock rule is queued.
		expect(await scheduleProtocol(deps, protocolId)).toBe(1);
		expect(lastEnqueue()[1]).toMatchObject({ ruleId: "lock-before" });
		expect(
			await fireRule(deps, {
				protocolId,
				ruleId: "notice",
				at: "2027-03-28T09:30:00Z",
			}),
		).toBe("stale");

		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		expect(
			await fireRule(deps, {
				protocolId,
				ruleId: "lock-before",
				at: "2027-03-28T09:00:00Z",
			}),
		).toBe("fired");
		// The lock's outbox event reschedules the protocol (see the outbox handler); the reschedule queues the notice.
		expect(await scheduleProtocol(deps, protocolId)).toBe(1);
		expect(lastEnqueue()[1]).toEqual({
			protocolId,
			ruleId: "notice",
			at: "2027-03-28T09:30:00Z",
		});

		now = Temporal.Instant.from("2027-03-28T09:30:00Z");
		expect(
			await fireRule(deps, {
				protocolId,
				ruleId: "notice",
				at: "2027-03-28T09:30:00Z",
			}),
		).toBe("fired");
		expect(
			(await runsOf(protocolId)).map((run) => run.rule).toSorted(),
		).toEqual(["lock-before", "notice"]);
	});
});

describe("firing a rule", () => {
	it("runs the action once: locks the agenda, records the run, audits and emits", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const deps = makeDeps();
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(deps, data)).toBe("fired");
		expect(await agendaLockedAt(protocolId)).toEqual(now);
		expect(await runsOf(protocolId)).toEqual([
			expect.objectContaining({
				rule: "lock-before",
				result: { outcome: "fired" },
			}),
		]);
		const audit = await db.query.auditLog.findMany({
			where: { action: "core:protocol.agenda-locked" },
		});
		expect(audit.some((entry) => entry.targetId === protocolId)).toBe(true);
		// A second run of the same job, or a duplicate from another instance, finds the run and does nothing.
		expect(await fireRule(deps, data)).toBe("done");
		expect(await runsOf(protocolId)).toHaveLength(1);
	});

	it("runs a rule once when several instances fire it at the same time", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		const results = await Promise.all([
			fireRule(makeDeps(), data),
			fireRule(makeDeps(), data),
			fireRule(makeDeps(), data),
		]);
		expect(results.filter((result) => result === "fired")).toHaveLength(1);
		expect(results.filter((result) => result === "done")).toHaveLength(2);
		expect(await runsOf(protocolId)).toHaveLength(1);
	});

	it("does not fire before the instant (the attempt fails and is retried)", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T08:00:00Z");
		await expect(
			fireRule(makeDeps(), {
				protocolId,
				ruleId: "lock-before",
				at: "2027-03-28T09:00:00Z",
			}),
		).rejects.toThrow("not yet");
		expect(await runsOf(protocolId)).toHaveLength(0);
	});

	it("does nothing for a rule that is gone or disabled, or for a protocol that is gone", async () => {
		const { protocolId, typeId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		await db
			.update(meetingType)
			.set({ rules: [] })
			.where(eq(meetingType.id, typeId));
		expect(await fireRule(makeDeps(), data)).toBe("stale");
		await db
			.update(meetingType)
			.set({ rules: [{ ...RULE, enabled: false }] })
			.where(eq(meetingType.id, typeId));
		expect(await fireRule(makeDeps(), data)).toBe("stale");
		expect(
			await fireRule(makeDeps(), {
				...data,
				protocolId: "00000000-0000-4000-8000-00000000ffff",
			}),
		).toBe("stale");
		expect(await runsOf(protocolId)).toHaveLength(0);
	});

	it("records a veto of the agenda lock as a result and does not lock", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(makeDeps({ hooks: veto("agenda.lock") }), data)).toBe(
			"vetoed",
		);
		expect(await agendaLockedAt(protocolId)).toBeNull();
		expect(await runsOf(protocolId)).toEqual([
			expect.objectContaining({
				result: { outcome: "vetoed", reason: "rules_test_veto" },
			}),
		]);
	});

	it("records a veto of the rule firing itself, before anything is written", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(makeDeps({ hooks: veto("rule.fire") }), data)).toBe(
			"vetoed",
		);
		expect(await agendaLockedAt(protocolId)).toBeNull();
	});

	it("gives the rule.fire hook the protocol and its type, before the action and after it in the transaction", async () => {
		const { typeId, protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const seen: { payload: unknown; inTransaction: boolean }[] = [];
		const recording = {
			run: async (
				name: unknown,
				payload: unknown,
				options?: { tx?: unknown },
			) => {
				if (name === "rule.fire") {
					seen.push({ payload, inTransaction: options?.tx !== undefined });
				}
				return options?.tx === undefined ? payload : undefined;
			},
		} as CoreHooks;
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(makeDeps({ hooks: recording }), data)).toBe("fired");
		const payload = { ruleId: "lock-before", protocolId, typeId };
		expect(seen).toEqual([
			{ payload, inTransaction: false },
			{ payload, inTransaction: true },
		]);
	});

	it("rolls the run back when the action fails, so a retry can fire it", async () => {
		const { protocolId } = await setup();
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		const failing = {
			run: async (
				name: unknown,
				payload: unknown,
				options?: { tx?: unknown },
			) => {
				if (name === "rule.fire" && options?.tx !== undefined) {
					throw new Error("boom");
				}
				return options?.tx === undefined ? payload : undefined;
			},
		} as CoreHooks;
		await expect(fireRule(makeDeps({ hooks: failing }), data)).rejects.toThrow(
			"boom",
		);
		expect(await runsOf(protocolId)).toHaveLength(0);
		expect(await agendaLockedAt(protocolId)).toBeNull();
		expect(await fireRule(makeDeps(), data)).toBe("fired");
	});

	it("keeps an agenda that is already locked and still records the run", async () => {
		const { protocolId } = await setup();
		const earlier = Temporal.Instant.from("2027-03-27T00:00:00Z");
		await db
			.update(protocol)
			.set({ agendaLockedAt: earlier })
			.where(eq(protocol.id, protocolId));
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const data = {
			protocolId,
			ruleId: "lock-before",
			at: "2027-03-28T09:00:00Z",
		};
		expect(await fireRule(makeDeps({ hooks: veto("agenda.lock") }), data)).toBe(
			"fired",
		);
		expect(await agendaLockedAt(protocolId)).toEqual(earlier);
	});
});

describe("plugin rule actions", () => {
	const MAIL_ACTION = "builtin:mail/send-invitation";
	const MAIL_CONFIG = {
		recipients: [{ target: "x@example.org" }],
		templates: { en: { subject: "S", body: "B" } },
	};
	const MAIL_RULE = {
		id: "invite",
		trigger: { kind: "before-start", offset: "PT1H" },
		action: { id: MAIL_ACTION, config: MAIL_CONFIG },
		enabled: true,
	};
	const data = (protocolId: string) => ({
		protocolId,
		ruleId: "invite",
		at: "2027-03-28T09:00:00Z",
	});

	it("waits, recording nothing, while the plugin of its action does not run", async () => {
		const { protocolId } = await setup({ rules: [MAIL_RULE] });
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const deps = makeDeps({ running: () => false });
		expect(await fireRule(deps, data(protocolId))).toBe("waiting");
		expect(await runsOf(protocolId)).toHaveLength(0);
		// Once the plugin runs, the same job fires the rule.
		expect(
			await fireRule(
				makeDeps({ running: (id) => id === "builtin:mail" }),
				data(protocolId),
			),
		).toBe("fired");
		expect(await runsOf(protocolId)).toHaveLength(1);
	});

	it("hands the run to the plugin through rule.action, inside its transaction", async () => {
		const { typeId, protocolId } = await setup({ rules: [MAIL_RULE] });
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		const seen: { name: unknown; payload: unknown; inTransaction: boolean }[] =
			[];
		const recording = {
			run: async (
				name: unknown,
				payload: unknown,
				options?: { tx?: unknown },
			) => {
				if (name === "rule.action") {
					seen.push({
						name,
						payload,
						inTransaction: options?.tx !== undefined,
					});
				}
				return options?.tx === undefined ? payload : undefined;
			},
		} as CoreHooks;
		expect(
			await fireRule(makeDeps({ hooks: recording }), data(protocolId)),
		).toBe("fired");
		const [run] = await runsOf(protocolId);
		expect(seen).toEqual([
			{
				name: "rule.action",
				inTransaction: true,
				payload: {
					protocolId,
					typeId,
					ruleRunId: run!.id,
					ruleId: "invite",
					actionId: MAIL_ACTION,
					config: MAIL_CONFIG,
				},
			},
		]);
	});

	it("leaves out a rule of a running plugin whose config the action refuses, as with a core action", async () => {
		const { protocolId } = await setup({
			rules: [
				{
					...MAIL_RULE,
					// A recipient with no complete template: the plugin's config check refuses it.
					action: {
						id: MAIL_ACTION,
						config: {
							recipients: [{ target: "x@example.org" }],
							templates: {},
						},
					},
				},
			],
		});
		now = Temporal.Instant.from("2027-03-28T09:00:00Z");
		expect(await fireRule(makeDeps(), data(protocolId))).toBe("stale");
	});
});

describe("stored rule lists the engine refuses", () => {
	it("leaves out a rule whose config the action does not take", async () => {
		const warn = vi.fn();
		const { protocolId } = await setup({
			rules: [
				{ ...RULE, action: { id: "core/lock-agenda", config: { extra: 1 } } },
			],
		});
		expect(
			await scheduleProtocol(makeDeps({ log: { warn } }), protocolId),
		).toBe(0);
		expect(warn).toHaveBeenCalledWith(
			{ rule: "lock-before" },
			"A rule's action config is invalid",
		);
	});
});

describe("the agenda-lock audit entry", () => {
	it("is written with the request that caused it", async () => {
		const { protocolId } = await setup();
		await db.transaction((tx) =>
			auditAgendaLocked(tx, {
				actor: { kind: "system" },
				protocolId,
				rule: "lock-before",
				request,
			}),
		);
		const entries = await db.query.auditLog.findMany({
			where: { action: "core:protocol.agenda-locked", targetId: protocolId },
		});
		expect(entries).toHaveLength(1);
	});
});

describe("rules that wait for a plugin's trigger", () => {
	const QUORUM_RULE = {
		id: "quorum",
		trigger: { kind: QUORUM, offset: "PT10M" },
		action: { id: "core/lock-agenda", config: {} },
		enabled: true,
	};
	const all = async <T>(rules: T) => rules;
	const occasionsOf = (protocolId: string) =>
		db.query.ruleOccurrence.findMany({
			where: { protocolId },
			orderBy: { id: "asc" },
		});
	/** The data of the fire jobs queued so far. */
	const fires = () =>
		queue.enqueue.mock.calls
			.filter(([name]) => name === FIRE_JOB)
			.map(([, data]) => data as Parameters<typeof fireRule>[1]);
	const START = Temporal.Instant.from("2027-03-28T10:00:00Z");
	const DUE = Temporal.Instant.from("2027-03-28T10:10:00Z");
	beforeEach(() => {
		now = START;
	});

	it("stores the occasion with its fire job, and starts the rule once per key", async () => {
		const { protocolId } = await setup({ rules: [QUORUM_RULE] });
		const report = (key: string) =>
			recordOccasion(makeDeps(), {
				trigger: QUORUM,
				protocolId,
				key,
				choose: all,
			});
		await report("first");
		await report("first");
		const [stored, ...more] = await occasionsOf(protocolId);
		expect(more).toEqual([]);
		expect(stored).toMatchObject({
			rule: "quorum",
			trigger: QUORUM,
			key: "first",
			occurredAt: START,
			firedAt: null,
			result: null,
		});
		expect(fires()).toEqual([
			{
				protocolId,
				ruleId: "quorum",
				at: DUE.toString(),
				occurrenceId: stored!.id,
			},
		]);
		expect(lastEnqueue()[2]).toMatchObject({
			singletonKey: `${protocolId}/quorum/${stored!.id}/${DUE.toString()}`,
			tx: expect.anything(),
		});
		await report("second");
		expect(await occasionsOf(protocolId)).toHaveLength(2);
		expect(fires()).toHaveLength(2);
	});

	it("starts only enabled rules of the trigger that the plugin chooses", async () => {
		const { protocolId } = await setup({
			rules: [
				QUORUM_RULE,
				{ ...QUORUM_RULE, id: "off", enabled: false },
				{
					...QUORUM_RULE,
					id: "lost",
					trigger: { kind: "example:quorum/lost" },
				},
				{ ...QUORUM_RULE, id: "refused" },
				RULE,
			],
		});
		const offered: string[][] = [];
		await recordOccasion(makeDeps(), {
			trigger: QUORUM,
			protocolId,
			key: "k",
			choose: async (rules) => {
				offered.push(rules.map((rule) => rule.id));
				return rules.filter((rule) => rule.id !== "refused");
			},
		});
		expect(offered).toEqual([["quorum", "refused"]]);
		const stored = await occasionsOf(protocolId);
		expect(stored.map((row) => row.rule)).toEqual(["quorum"]);
	});

	it("does nothing when no rule waits, none is chosen or the protocol does not exist", async () => {
		const { protocolId } = await setup({ rules: [QUORUM_RULE] });
		const plain = await setup();
		const choose = vi.fn(async () => []);
		const report = (id: string) =>
			recordOccasion(makeDeps(), {
				trigger: QUORUM,
				protocolId: id,
				key: "k",
				choose,
			});
		await report(protocolId);
		expect(choose).toHaveBeenCalledOnce();
		await report(plain.protocolId);
		await report("00000000-0000-4000-8000-00000000ffff");
		await report("not-an-id");
		expect(choose).toHaveBeenCalledOnce();
		expect(await occasionsOf(protocolId)).toEqual([]);
		expect(queue.enqueue).not.toHaveBeenCalled();
	});

	/** A protocol with one reported occasion, and the data of its fire job. */
	async function reported(rule: Record<string, unknown> = QUORUM_RULE) {
		const { protocolId, typeId } = await setup({ rules: [rule] });
		await recordOccasion(makeDeps(), {
			trigger: QUORUM,
			protocolId,
			key: "k",
			choose: all,
		});
		return { protocolId, typeId, data: fires().at(-1)! };
	}

	it("runs the action once however many instances fire it, and records it with the occasion", async () => {
		const { protocolId, data } = await reported();
		now = DUE;
		const results = await Promise.all([
			fireRule(makeDeps(), data),
			fireRule(makeDeps(), data),
			fireRule(makeDeps(), data),
		]);
		expect(results.toSorted()).toEqual(["done", "done", "fired"]);
		expect(await agendaLockedAt(protocolId)).toEqual(DUE);
		expect(await occasionsOf(protocolId)).toMatchObject([
			{ firedAt: DUE, result: { outcome: "fired" } },
		]);
		expect(await runsOf(protocolId)).toEqual([]);
		// The reconcile has nothing left to queue.
		queue.enqueue.mockClear();
		expect(await scheduleProtocol(makeDeps(), protocolId)).toBe(0);
	});

	it("records a veto with the occasion", async () => {
		const { protocolId, data } = await reported();
		now = DUE;
		expect(await fireRule(makeDeps({ hooks: veto("rule.fire") }), data)).toBe(
			"vetoed",
		);
		expect(await occasionsOf(protocolId)).toMatchObject([
			{ result: { outcome: "vetoed", reason: "rules_test_veto" } },
		]);
		expect(await agendaLockedAt(protocolId)).toBeNull();
	});

	it("waits while the trigger's plugin is off, and the reconcile queues it again", async () => {
		const { protocolId, data } = await reported();
		now = DUE;
		const warn = vi.fn();
		expect(
			await fireRule(makeDeps({ running: () => false, log: { warn } }), data),
		).toBe("waiting");
		expect(warn).toHaveBeenCalledOnce();
		// The job is done, so its key is free again.
		keys.clear();
		expect(await scheduleProtocol(makeDeps(), protocolId)).toBe(1);
		expect(lastEnqueue()[1]).toEqual(data);
		// It is queued now: nothing new is counted.
		expect(await scheduleProtocol(makeDeps(), protocolId)).toBe(0);
	});

	it("does not run a rule that got another trigger, nor an occasion that is gone", async () => {
		const { protocolId, typeId, data } = await reported();
		now = DUE;
		expect(
			await fireRule(makeDeps(), {
				...data,
				occurrenceId: "00000000-0000-4000-8000-00000000ffff",
			}),
		).toBe("stale");
		await db
			.update(meetingType)
			.set({
				rules: [{ ...QUORUM_RULE, trigger: { kind: "example:quorum/lost" } }],
			})
			.where(eq(meetingType.id, typeId));
		expect(await fireRule(makeDeps(), data)).toBe("stale");
		keys.clear();
		expect(await scheduleProtocol(makeDeps(), protocolId)).toBe(0);
	});

	it("leaves out rules with an unknown trigger or a config the trigger does not take", async () => {
		const warn = vi.fn();
		const { protocolId } = await setup({
			rules: [
				{ ...QUORUM_RULE, id: "gone", trigger: { kind: "gone:plugin/seen" } },
				{
					...QUORUM_RULE,
					id: "config",
					trigger: { kind: QUORUM, config: { least: "many" } },
				},
			],
		});
		expect(
			await scheduleProtocol(makeDeps({ log: { warn } }), protocolId),
		).toBe(0);
		expect(warn.mock.calls).toEqual([
			[{ rule: "gone" }, "A rule names a trigger that is not known"],
			[{ rule: "config" }, "A rule's trigger config is invalid"],
		]);
	});
});
