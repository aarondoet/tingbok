/*
 * The rules engine. Pure scheduling logic with injected dependencies, so the jobs and the tests
 * run the same code:
 *
 * - `scheduleProtocol` enqueues one keyed fire job per rule that has an instant and has not fired yet. The
 *   singleton key holds the instant, so a changed date or zone queues a new job and leaves the old one to find it
 *   stale. A rule before the start that is late runs only while the meeting is ahead (`isTooLate`).
 * - `fireRule` recomputes the instant when the job runs; a job whose instant no longer matches, or whose rule is
 *   gone or disabled, does nothing. Otherwise it writes the `rule_run` row (unique per rule and protocol) and runs
 *   the action in the same transaction, so two instances firing one rule run it once.
 * - A rule that waits for a plugin's trigger has no instant of its own: `recordOccasion` stores a
 *   `rule_occurrence` row for each rule the plugin's report starts and queues its fire job. From there it goes the
 *   same way, except that the row, not a `rule_run`, records the run, so such a rule runs once per occasion.
 */
import { and, eq, isNull } from "drizzle-orm";
import { HookAbort } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { Database, Transaction } from "../db/index.ts";
import { ruleOccurrence, ruleRun } from "../db/schema/index.ts";
import type { Logger } from "../log.ts";
import type { Jobs } from "../jobs/types.ts";
import type { CoreHooks } from "../hook-points.ts";
import { isUuid } from "../permissions/resources.ts";
import {
	isCoreActionId,
	ruleAction,
	ruleTrigger,
} from "#lib/rules/catalogue.ts";
import { isCoreTrigger, StoredRule } from "#lib/rules/values.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { TimezoneContext } from "#lib/time/timezone.ts";
import { coreActionHandlers } from "./actions.ts";
import { type FireFacts, fireInstant, isTooLate } from "./time.ts";

export const FIRE_JOB = "core:rules/fire";
export const RECONCILE_PROTOCOL_JOB = "core:rules/reconcile-protocol";
export const RECONCILE_JOB = "core:rules/reconcile";

/** A rule the engine can run: enabled or not, with a known trigger and action whose configs are valid. */
export type RunnableRule = StoredRule;

/**
 * The payload of a fire job. `at` is the instant the job was queued for (ISO 8601). `occurrenceId` names the
 * occasion of a plugin's trigger that started the rule.
 */
export type FireData = {
	protocolId: string;
	ruleId: string;
	at: string;
	occurrenceId?: string;
};

/**
 * What a fire job did. `stale` covers a rule that is gone, disabled, rescheduled, or too late for its meeting. `waiting` is a rule whose
 * trigger or action belongs to a plugin that does not run now: nothing is recorded, so a later reconcile fires it.
 */
export type FireResult = "fired" | "vetoed" | "done" | "stale" | "waiting";

export type RulesDeps = {
	database: Database;
	hooks: CoreHooks;
	jobs: Pick<Jobs, "enqueue">;
	clock: () => Temporal.Instant;
	/** `getTimezone()` in production. */
	zone: (ctx: TimezoneContext) => Promise<string>;
	/** Whether a plugin runs on this instance; a rule runs only while the plugins of its trigger and action run. */
	running: (pluginId: string) => boolean;
	log?: Pick<Logger, "warn">;
};

/**
 * The rules of a stored list that the engine can run. A rule with an unknown trigger or action or an invalid config
 * is left out (and logged), so a plugin that is gone cannot break the others.
 */
export function runnableRules(
	raw: unknown,
	log?: Pick<Logger, "warn">,
): RunnableRule[] {
	if (!Array.isArray(raw)) {
		log?.warn({}, "A meeting type's stored rules are not a list");
		return [];
	}
	const rules: RunnableRule[] = [];
	for (const item of raw) {
		const parsed = v.safeParse(StoredRule, item);
		if (!parsed.success) {
			log?.warn({}, "A stored rule does not parse and is not run");
			continue;
		}
		const rule = parsed.output;
		const entry = ruleAction(rule.action.id);
		if (entry === undefined) {
			log?.warn({ rule: rule.id }, "A rule names an action that is not known");
			continue;
		}
		const trigger = ruleTrigger(rule.trigger.kind);
		if (trigger === undefined) {
			log?.warn({ rule: rule.id }, "A rule names a trigger that is not known");
			continue;
		}
		if (!v.is(entry.config, rule.action.config)) {
			log?.warn({ rule: rule.id }, "A rule's action config is invalid");
			continue;
		}
		if (!v.is(trigger.config, rule.trigger.config ?? {})) {
			log?.warn({ rule: rule.id }, "A rule's trigger config is invalid");
			continue;
		}
		rules.push(rule);
	}
	return rules;
}

/** The delay from `now` to `at`, never negative. */
function delayUntil(now: Temporal.Instant, at: Temporal.Instant) {
	return Temporal.Duration.from({
		milliseconds: Math.max(0, at.epochMilliseconds - now.epochMilliseconds),
	});
}

/** The protocol facts and the type's rules, read together. */
async function loadProtocol(database: Database, protocolId: string) {
	const row = await database.query.protocol.findFirst({
		columns: {
			id: true,
			typeId: true,
			status: true,
			startsAtLocal: true,
			dateOnly: true,
			createdAt: true,
			publishedAt: true,
			agendaLockedAt: true,
		},
		where: { id: protocolId },
		with: { type: { columns: { rules: true, defaultStartTime: true } } },
	});
	return row;
}

/** The facts a fire time reads, with the zone resolved for this protocol. */
async function factsOf(
	deps: Pick<RulesDeps, "zone">,
	row: NonNullable<Awaited<ReturnType<typeof loadProtocol>>>,
): Promise<FireFacts> {
	return {
		zone: await deps.zone({
			protocol: { id: row.id },
			meetingType: { id: row.typeId },
		}),
		startsAtLocal: row.startsAtLocal,
		dateOnly: row.dateOnly,
		started: row.status !== "planned",
		defaultStartTime: row.type.defaultStartTime,
		createdAt: row.createdAt,
		publishedAt: row.publishedAt,
		agendaLockedAt: row.agendaLockedAt,
	};
}

/**
 * Queues a fire job for each rule of the protocol's type that has an instant and has not fired. Returns how many
 * jobs were queued (a job already queued for the same instant is not counted).
 */
export async function scheduleProtocol(
	deps: RulesDeps,
	protocolId: string,
): Promise<number> {
	const row = await loadProtocol(deps.database, protocolId);
	if (!row) return 0;
	const rules = runnableRules(row.type.rules, deps.log).filter(
		(rule) => rule.enabled,
	);
	if (rules.length === 0) return 0;
	const [runs, occurrences] = await Promise.all([
		deps.database.query.ruleRun.findMany({
			columns: { rule: true },
			where: { protocolId },
		}),
		deps.database.query.ruleOccurrence.findMany({
			where: { protocolId, firedAt: { isNull: true } },
		}),
	]);
	const done = new Set(runs.map((run) => run.rule));
	const facts = await factsOf(deps, row);
	let queued = 0;
	for (const rule of rules) {
		if (isCoreTrigger(rule.trigger.kind)) {
			if (done.has(rule.id)) continue;
			if (await queueFire(deps, rule, protocolId, facts)) queued += 1;
			continue;
		}
		for (const occurrence of occurrences) {
			if (!isOf(occurrence, rule)) continue;
			if (await queueFire(deps, rule, protocolId, facts, { occurrence })) {
				queued += 1;
			}
		}
	}
	return queued;
}

/** What the engine reads of a stored occasion. */
type Occurrence = Pick<
	typeof ruleOccurrence.$inferSelect,
	"id" | "rule" | "trigger" | "occurredAt"
>;

/** Whether an occasion is one the rule waits for: the rule may have got another trigger since. */
const isOf = (occurrence: Occurrence, rule: RunnableRule) =>
	occurrence.rule === rule.id && occurrence.trigger === rule.trigger.kind;

/**
 * Queues the fire job of a rule, for an occasion or by the protocol's own facts. False when the rule has no instant
 * yet or has missed its moment, or when a job for the same instant is queued already.
 */
async function queueFire(
	deps: Pick<RulesDeps, "jobs" | "clock">,
	rule: RunnableRule,
	protocolId: string,
	facts: FireFacts,
	{ occurrence, tx }: { occurrence?: Occurrence; tx?: Transaction } = {},
): Promise<boolean> {
	const at = fireInstant(rule.trigger, {
		...facts,
		...(occurrence ? { occurredAt: occurrence.occurredAt } : {}),
	});
	if (!at || isTooLate(rule.trigger, facts, at, deps.clock())) return false;
	const instant = at.toString();
	const data: FireData = { protocolId, ruleId: rule.id, at: instant };
	const key = [protocolId, rule.id, occurrence?.id, instant]
		.filter((part) => part !== undefined)
		.join("/");
	const id = await deps.jobs.enqueue(
		FIRE_JOB,
		occurrence ? { ...data, occurrenceId: occurrence.id } : data,
		{
			delay: delayUntil(deps.clock(), at),
			singletonKey: key,
			...(tx ? { tx } : {}),
		},
	);
	return id !== null;
}

/** An occasion of a plugin's trigger, as `ctx.rules.fire` reports it. */
export type Occasion = {
	/** The trigger's id. */
	trigger: string;
	protocolId: string;
	/** The plugin's name for the occasion: a rule starts once per key. */
	key: string;
	/** Which of the rules that wait for the trigger the occasion starts. */
	choose: (rules: RunnableRule[]) => Promise<readonly RunnableRule[]>;
};

/**
 * Starts the enabled rules of the protocol's type that an occasion of a plugin's trigger is for: the occasion and
 * the rule's fire job are stored in one transaction. An occasion that is known already starts nothing.
 */
export async function recordOccasion(
	deps: Omit<RulesDeps, "hooks" | "running">,
	{ trigger, protocolId, key, choose }: Occasion,
): Promise<void> {
	const row = isUuid(protocolId)
		? await loadProtocol(deps.database, protocolId)
		: undefined;
	if (!row) return;
	const waiting = runnableRules(row.type.rules, deps.log).filter(
		(rule) => rule.enabled && rule.trigger.kind === trigger,
	);
	if (waiting.length === 0) return;
	const started = await choose(waiting);
	if (started.length === 0) return;
	const facts = await factsOf(deps, row);
	const occurredAt = deps.clock();
	await deps.database.transaction(async (tx) => {
		const stored = await tx
			.insert(ruleOccurrence)
			.values(
				started.map((rule) => ({
					rule: rule.id,
					protocolId,
					trigger,
					key,
					occurredAt,
				})),
			)
			.onConflictDoNothing()
			.returning();
		for (const occurrence of stored) {
			const rule = started.find(({ id }) => id === occurrence.rule)!;
			await queueFire(deps, rule, protocolId, facts, { occurrence, tx });
		}
	});
}

/** Runs one fire job. See the module comment for the rules it follows. */
export async function fireRule(
	deps: RulesDeps,
	data: FireData,
): Promise<FireResult> {
	const row = await loadProtocol(deps.database, data.protocolId);
	if (!row) return "stale";
	const rule = runnableRules(row.type.rules, deps.log).find(
		(candidate) => candidate.id === data.ruleId && candidate.enabled,
	);
	if (!rule) return "stale";
	const occurrence =
		data.occurrenceId === undefined
			? undefined
			: await deps.database.query.ruleOccurrence.findFirst({
					where: { id: data.occurrenceId },
				});
	if (occurrence && !isOf(occurrence, rule)) return "stale";
	const facts: FireFacts = {
		...(await factsOf(deps, row)),
		...(occurrence ? { occurredAt: occurrence.occurredAt } : {}),
	};
	const at = fireInstant(rule.trigger, facts);
	if (!at || at.toString() !== data.at) return "stale";
	const now = deps.clock();
	if (isTooLate(rule.trigger, facts, at, now)) return "stale";
	if (Temporal.Instant.compare(now, at) < 0) {
		// The job ran before its instant (a clock that disagrees): fail the attempt, so the retry comes later.
		throw new Error(`Rule ${rule.id} fires at ${at.toString()}, not yet`);
	}
	const off = [ruleTrigger(rule.trigger.kind), ruleAction(rule.action.id)]
		.map((entry) => entry?.owner)
		.find((owner) => owner !== undefined && !deps.running(owner));
	if (off !== undefined) {
		deps.log?.warn(
			{ rule: rule.id, plugin: off },
			"A rule's trigger or action belongs to a plugin that is not running; the rule waits",
		);
		return "waiting";
	}
	const log = runLog(data.protocolId, rule.id, occurrence?.id);
	return deps.database.transaction(async (tx) => {
		const ruleRunId = await log.claim(tx, now);
		if (ruleRunId === undefined) return "done";
		const payload = {
			ruleId: rule.id,
			protocolId: data.protocolId,
			typeId: row.typeId,
		};
		try {
			await deps.hooks.run("rule.fire", payload);
			await runAction(deps, tx, {
				ruleRunId,
				protocolId: data.protocolId,
				typeId: row.typeId,
				rule,
				now,
			});
			await deps.hooks.run("rule.fire", payload, { tx });
			return "fired";
		} catch (error) {
			if (!(error instanceof HookAbort)) throw error;
			// A veto is a result, not a failure: it is recorded and the rule is not retried.
			// The message key, not its text: the text is localised when it is shown.
			await log.record(tx, { outcome: "vetoed", reason: error.reason.key });
			return "vetoed";
		}
	});
}

/** What a run left: the rule's action ran, or a hook refused it for a reason (a message key). */
type RunResult = { outcome: "fired" } | { outcome: "vetoed"; reason: string };

/**
 * Where a run is recorded: the `rule_run` row of the rule and the protocol, or the occasion that started the rule.
 * `claim` returns the run's id, or `undefined` when the rule ran already; of two instances that claim one run, the
 * second waits for the first.
 */
function runLog(protocolId: string, rule: string, occurrenceId?: string) {
	const fired: RunResult = { outcome: "fired" };
	if (occurrenceId !== undefined) {
		return {
			async claim(tx: Transaction, firedAt: Temporal.Instant) {
				const [claimed] = await tx
					.update(ruleOccurrence)
					.set({ firedAt, result: fired })
					.where(
						and(
							eq(ruleOccurrence.id, occurrenceId),
							isNull(ruleOccurrence.firedAt),
						),
					)
					.returning({ id: ruleOccurrence.id });
				return claimed?.id;
			},
			async record(tx: Transaction, result: RunResult) {
				await tx
					.update(ruleOccurrence)
					.set({ result })
					.where(eq(ruleOccurrence.id, occurrenceId));
			},
		};
	}
	return {
		async claim(tx: Transaction, firedAt: Temporal.Instant) {
			const [claimed] = await tx
				.insert(ruleRun)
				.values({ rule, protocolId, firedAt, result: fired })
				.onConflictDoNothing()
				.returning({ id: ruleRun.id });
			return claimed?.id;
		},
		async record(tx: Transaction, result: RunResult) {
			await tx
				.update(ruleRun)
				.set({ result })
				.where(and(eq(ruleRun.rule, rule), eq(ruleRun.protocolId, protocolId)));
		},
	};
}

/** What a rule run gives its action: the run's transaction and the facts of the run. */
type RunFacts = {
	ruleRunId: string;
	protocolId: string;
	typeId: string;
	rule: RunnableRule;
	now: Temporal.Instant;
};

/**
 * Runs a rule's action inside the run's transaction. A core action writes its change there. A plugin action is
 * handed to the plugin through the `rule.action` after-hook, whose outbox event commits with the run; the plugin
 * handles it at least once, so its writes are keyed by the run.
 */
async function runAction(
	deps: RulesDeps,
	tx: Transaction,
	run: RunFacts,
): Promise<void> {
	const { rule } = run;
	if (isCoreActionId(rule.action.id)) {
		await coreActionHandlers[rule.action.id]({
			tx,
			protocolId: run.protocolId,
			typeId: run.typeId,
			rule: rule.id,
			now: run.now,
			hooks: deps.hooks,
		});
		return;
	}
	await deps.hooks.run(
		"rule.action",
		{
			protocolId: run.protocolId,
			typeId: run.typeId,
			ruleRunId: run.ruleRunId,
			ruleId: rule.id,
			actionId: rule.action.id,
			config: rule.action.config,
		},
		{ tx },
	);
}

/** Queues a reconcile of every protocol whose type has an enabled rule. Returns how many were queued. */
export async function reconcileAll(deps: RulesDeps): Promise<number> {
	const types = await deps.database.query.meetingType.findMany({
		columns: { id: true, rules: true },
	});
	const typeIds = types
		.filter((type) =>
			runnableRules(type.rules, deps.log).some((rule) => rule.enabled),
		)
		.map((type) => type.id);
	if (typeIds.length === 0) return 0;
	const protocols = await deps.database.query.protocol.findMany({
		columns: { id: true },
		where: { typeId: { in: typeIds } },
	});
	for (const { id } of protocols) {
		await deps.jobs.enqueue(
			RECONCILE_PROTOCOL_JOB,
			{ protocolId: id },
			{ singletonKey: id },
		);
	}
	return protocols.length;
}
