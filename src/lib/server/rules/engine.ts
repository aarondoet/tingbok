/*
 * The rules engine. Pure scheduling logic with injected dependencies, so the jobs and the tests
 * run the same code:
 *
 * - `scheduleProtocol` enqueues one keyed fire job per rule that has an instant and has not fired yet. The
 *   singleton key holds the instant, so a changed date or zone queues a new job and leaves the old one to find it
 *   stale.
 * - `fireRule` recomputes the instant when the job runs; a job whose instant no longer matches, or whose rule is
 *   gone or disabled, does nothing. Otherwise it writes the `rule_run` row (unique per rule and protocol) and runs
 *   the action in the same transaction, so two instances firing one rule run it once.
 */
import { eq, and } from "drizzle-orm";
import { HookAbort } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import type { Database, Transaction } from "../db/index.ts";
import { ruleRun } from "../db/schema/index.ts";
import type { Logger } from "../log.ts";
import type { Jobs } from "../jobs/types.ts";
import type { CoreHooks } from "../hook-points.ts";
import { isCoreActionId, ruleAction } from "#lib/rules/catalogue.ts";
import { StoredRule } from "#lib/rules/values.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { TimezoneContext } from "#lib/time/timezone.ts";
import { coreActionHandlers } from "./actions.ts";
import { type FireFacts, fireInstant } from "./time.ts";

export const FIRE_JOB = "core:rules/fire";
export const RECONCILE_PROTOCOL_JOB = "core:rules/reconcile-protocol";
export const RECONCILE_JOB = "core:rules/reconcile";

/** A rule the engine can run: enabled or not, with a known action whose config is valid. */
export type RunnableRule = StoredRule;

/** The payload of a fire job. `at` is the instant the job was queued for (ISO 8601). */
export type FireData = { protocolId: string; ruleId: string; at: string };

/**
 * What a fire job did. `stale` covers a rule that is gone, disabled, or rescheduled. `waiting` is a rule whose
 * action belongs to a plugin that does not run now: nothing is recorded, so a later reconcile fires it.
 */
export type FireResult = "fired" | "vetoed" | "done" | "stale" | "waiting";

export type RulesDeps = {
	database: Database;
	hooks: CoreHooks;
	jobs: Pick<Jobs, "enqueue">;
	clock: () => Temporal.Instant;
	/** `getTimezone()` in production. */
	zone: (ctx: TimezoneContext) => Promise<string>;
	/** Whether a plugin runs on this instance; a plugin action runs only while its plugin runs. */
	running: (pluginId: string) => boolean;
	log?: Pick<Logger, "warn">;
};

/**
 * The rules of a stored list that the engine can run. A rule with an unknown action or an invalid config is left
 * out (and logged), so a plugin that is gone cannot break the others.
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
		const config = v.safeParse(entry.config, rule.action.config);
		if (!config.success) {
			log?.warn({ rule: rule.id }, "A rule's action config is invalid");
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
	deps: RulesDeps,
	row: NonNullable<Awaited<ReturnType<typeof loadProtocol>>>,
): Promise<FireFacts> {
	return {
		zone: await deps.zone({
			protocol: { id: row.id },
			meetingType: { id: row.typeId },
		}),
		startsAtLocal: row.startsAtLocal,
		dateOnly: row.dateOnly,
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
	const fired = await deps.database.query.ruleRun.findMany({
		columns: { rule: true },
		where: { protocolId },
	});
	const done = new Set(fired.map((run) => run.rule));
	const facts = await factsOf(deps, row);
	let queued = 0;
	for (const rule of rules) {
		if (done.has(rule.id)) continue;
		const at = fireInstant(rule.trigger, facts);
		if (!at) continue;
		const id = await deps.jobs.enqueue(
			FIRE_JOB,
			{ protocolId, ruleId: rule.id, at: at.toString() },
			{
				delay: delayUntil(deps.clock(), at),
				singletonKey: `${protocolId}/${rule.id}/${at.toString()}`,
			},
		);
		if (id !== null) queued += 1;
	}
	return queued;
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
	const at = fireInstant(rule.trigger, await factsOf(deps, row));
	if (!at || at.toString() !== data.at) return "stale";
	const now = deps.clock();
	if (Temporal.Instant.compare(now, at) < 0) {
		// The job ran before its instant (a clock that disagrees): fail the attempt, so the retry comes later.
		throw new Error(`Rule ${rule.id} fires at ${at.toString()}, not yet`);
	}
	const entry = ruleAction(rule.action.id);
	if (entry?.owner !== undefined && !deps.running(entry.owner)) {
		deps.log?.warn(
			{ rule: rule.id, plugin: entry.owner },
			"A rule's action belongs to a plugin that is not running; the rule waits",
		);
		return "waiting";
	}
	return deps.database.transaction(async (tx) => {
		const inserted = await tx
			.insert(ruleRun)
			.values({
				rule: rule.id,
				protocolId: data.protocolId,
				firedAt: now,
				result: { outcome: "fired" },
			})
			.onConflictDoNothing()
			.returning({ id: ruleRun.id });
		if (inserted.length === 0) return "done";
		const payload = {
			ruleId: rule.id,
			protocolId: data.protocolId,
			typeId: row.typeId,
		};
		try {
			await deps.hooks.run("rule.fire", payload);
			await runAction(deps, tx, {
				ruleRunId: inserted[0]!.id,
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
			await tx
				.update(ruleRun)
				.set({
					// The message key, not its text: the text is localised when it is shown.
					result: { outcome: "vetoed", reason: error.reason.key },
				})
				.where(
					and(
						eq(ruleRun.rule, rule.id),
						eq(ruleRun.protocolId, data.protocolId),
					),
				);
			return "vetoed";
		}
	});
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
