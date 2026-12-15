/*
 * The webhook subsystem (§10.7). Webhooks receive events through the outbox like any handler: the
 * handler `core:webhooks` builds each event's data for the receiver and fans it out to the endpoints
 * that subscribe to it (`fanOut`). Deliveries, retries and the purge run as jobs (`webhookJobs`).
 *
 * Its dependencies come from the instance at startup (`registerWebhookDeps`), as the rules' do, so this
 * module imports nothing from the plugin runtime.
 */
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { getTimezone } from "#lib/time/timezone.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import { outboxHandlers } from "../outbox/registry.ts";
import type { OutboxEvent, OutboxHandler } from "../outbox/types.ts";
import {
	CORE_WEBHOOK_EVENTS,
	type ProtocolFacts,
	protocolData,
	registerPluginEventType,
} from "./events.ts";
import {
	DELIVER_JOB,
	DELIVER_RETRY_LIMIT,
	deliverOne,
	fanOut,
	PURGE_CRON,
	PURGE_JOB,
	purgeOld,
	type WebhookDeps,
} from "./deliver.ts";

/** The handler's name; it keys the outbox deliveries, so it never changes. */
export const WEBHOOK_HANDLER = "core:webhooks";

let provider: (() => WebhookDeps) | undefined;

/** Connects the instance's dependencies (database, queue, hooks, settings key, public URL). */
export function registerWebhookDeps(get: () => WebhookDeps): void {
	provider = get;
	ensureWebhookHandler();
}

function depsOrThrow(): WebhookDeps {
	if (!provider) throw new Error("The webhook dependencies are not registered");
	return provider();
}

/**
 * The facts of a protocol for an event: from the payload when the change carried them (a deleted
 * protocol is gone by the time the event runs), otherwise read from the database.
 */
async function factsOf(
	payload: Record<string, unknown>,
	deps: WebhookDeps,
): Promise<ProtocolFacts> {
	if (
		typeof payload.slug === "string" &&
		typeof payload.typeName === "string"
	) {
		return {
			protocolId: String(payload.protocolId),
			slug: payload.slug,
			typeId: String(payload.typeId),
			typeName: payload.typeName,
			date: (payload.date as string | null) ?? null,
		};
	}
	const row = await deps.database
		.select({
			id: protocol.id,
			slug: protocol.slug,
			typeId: protocol.typeId,
			startsAtLocal: protocol.startsAtLocal,
			typeName: meetingType.name,
		})
		.from(protocol)
		.innerJoin(meetingType, eq(meetingType.id, protocol.typeId))
		.where(eq(protocol.id, String(payload.protocolId)))
		.then((rows) => rows[0]);
	if (!row)
		throw new Error(`The protocol ${String(payload.protocolId)} is not there`);
	return {
		protocolId: row.id,
		slug: row.slug,
		typeId: row.typeId,
		typeName: row.typeName,
		date: row.startsAtLocal ? row.startsAtLocal.toPlainDate().toString() : null,
	};
}

/**
 * The receiver's data for one event, checked against the event's schema. A plugin's event carries
 * its own data, which its schema has already checked.
 */
export async function dataOf(
	event: OutboxEvent,
	deps: WebhookDeps,
): Promise<unknown> {
	const core = CORE_WEBHOOK_EVENTS.find((entry) => entry.outbox === event.name);
	if (!core) return event.payload;
	const payload = event.payload as Record<string, unknown>;
	let data: Record<string, unknown>;
	if (core.type === "plugin.enabled") {
		data = payload;
	} else {
		const facts = await factsOf(payload, deps);
		data = { ...protocolData(facts, deps.publicUrl) };
		if (core.type === "protocol.status-changed") {
			data.from = payload.from;
			data.to = payload.to;
		} else if (core.type === "agenda.locked") {
			data.lockedAt = payload.at;
		} else if (core.type === "attachment.added") {
			data.attachmentId = payload.attachmentId;
			data.access = payload.access;
		}
	}
	return v.parse(core.schema, data);
}

/** The handler of the `core:webhooks` outbox handler: builds the data and fans it out. */
export const webhookHandler: OutboxHandler = {
	name: WEBHOOK_HANDLER,
	events: CORE_WEBHOOK_EVENTS.map((event) => event.outbox),
	handle: async (event) => {
		const deps = depsOrThrow();
		await fanOut(deps, event, await dataOf(event, deps));
	},
};

/** Registers the webhook handler once per process; plugins may subscribe before the jobs start. */
function ensureWebhookHandler(): void {
	if (!outboxHandlers.get(WEBHOOK_HANDLER))
		outboxHandlers.register(webhookHandler);
}

/** Subscribes the webhook subsystem to an event name (`<ns>:<name>/<event>`, a plugin event). */
export function subscribeWebhooks(eventName: string): void {
	ensureWebhookHandler();
	outboxHandlers.subscribe(WEBHOOK_HANDLER, eventName);
	registerPluginEventType(eventName);
}

/** The delivery job and the daily purge. */
export async function webhookJobs(): Promise<JobDefinition[]> {
	const tz = await getTimezone();
	return [
		{
			name: DELIVER_JOB,
			keyed: true,
			concurrency: 4,
			retry: {
				limit: DELIVER_RETRY_LIMIT,
				delaySeconds: 30,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async (data, run) => {
				const { deliveryId } = data as { deliveryId: string };
				await deliverOne(depsOrThrow(), deliveryId, {
					attempt: run.attempt,
					final: run.attempt >= DELIVER_RETRY_LIMIT,
				});
			},
		},
		{
			name: PURGE_JOB,
			retry: {
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async () => {
				const deps = depsOrThrow();
				await purgeOld(deps.database, deps.clock);
			},
			schedule: { cron: PURGE_CRON, tz },
		},
	];
}
