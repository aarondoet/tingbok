/*
 * The rules engine's jobs: the fire job (keyed per rule, protocol and instant), the per-protocol
 * reconcile (keyed per protocol), and the periodic reconcile that fans out to every protocol with rules. An
 * outbox handler queues the per-protocol reconcile when a protocol is created or published, when its date or its status
 * changes, or when its agenda is locked, so its rules are scheduled at once, not at the next periodic run.
 */
import { getTimezone } from "#lib/time/timezone.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { type OutboxHandler, outboxHandlers } from "../outbox/index.ts";
import {
	FIRE_JOB,
	fireRule,
	type FireData,
	RECONCILE_JOB,
	RECONCILE_PROTOCOL_JOB,
	reconcileAll,
	type RulesDeps,
	scheduleProtocol,
} from "./engine.ts";

/** Every five minutes: the periodic reconcile picks up date and zone changes without a restart. */
export const RECONCILE_CRON = "*/5 * * * *";

/** The outbox handler that schedules a protocol's rules after it is created or published. */
export const RULES_SCHEDULE_HANDLER = "core:rules-schedule";

const RETRY = {
	limit: 5,
	delaySeconds: 60,
	backoff: true,
	maxDelaySeconds: 3600,
};

/**
 * The rules jobs. The dependencies come from a function, because the queue and the database are only ready when a
 * job runs (after startup), as the indexer's jobs do.
 */
export async function rulesJobs(
	deps: () => RulesDeps,
): Promise<JobDefinition[]> {
	return [
		{
			name: FIRE_JOB,
			keyed: true,
			retry: RETRY,
			handler: async (data) => {
				await fireRule(deps(), data as FireData);
			},
		},
		{
			name: RECONCILE_PROTOCOL_JOB,
			keyed: true,
			retry: RETRY,
			handler: async (data) => {
				await scheduleProtocol(
					deps(),
					(data as { protocolId: string }).protocolId,
				);
			},
		},
		{
			name: RECONCILE_JOB,
			retry: RETRY,
			handler: async () => {
				await reconcileAll(deps());
			},
			schedule: { cron: RECONCILE_CRON, tz: await getTimezone() },
		},
	];
}

/** The outbox handler for the events of a protocol that give its rules an instant or move it. */
export function rulesScheduleHandler(
	jobs: () => Pick<RulesDeps["jobs"], "enqueue">,
): OutboxHandler {
	return {
		name: RULES_SCHEDULE_HANDLER,
		// The outbox names of these hook points (`core:<point>`).
		events: [
			"protocol.create",
			"protocol.update-meta",
			"protocol.status-change",
			"protocol.publish",
			"agenda.lock",
		].map((point) => `core:${point}`),
		handle: async (event) => {
			const { protocolId } = event.payload as { protocolId: string };
			await jobs().enqueue(
				RECONCILE_PROTOCOL_JOB,
				{ protocolId },
				{ singletonKey: protocolId },
			);
		},
	};
}

/** Registers the rules' outbox handler once; a second start of the same process does nothing. */
export function registerRuleHandlers(
	jobs: () => Pick<RulesDeps["jobs"], "enqueue">,
): void {
	if (!outboxHandlers.get(RULES_SCHEDULE_HANDLER)) {
		outboxHandlers.register(rulesScheduleHandler(jobs));
	}
}
