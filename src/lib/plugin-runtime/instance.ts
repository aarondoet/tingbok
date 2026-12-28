/*
 * The instance's hooks engine (docs/adr/0033-hooks-engine.md). Core's call sites and the plugins of this instance fire
 * and register hooks through it. Its registrations are configuration, identical on every instance;
 * the plugins that run come from the plugin registry (`setActivePlugins`, P3-9). Until a resolution
 * is applied, only core's hooks run.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { m } from "#lib/i18n/generated/messages.js";
import { setTimezoneResolver } from "#lib/time/timezone.ts";
import { auditHookFailed } from "../server/audit/core.ts";
import type { AuditRequest } from "../server/audit/log.ts";
import { type KeyCheck, verifyApiKey } from "../server/api-keys/service.ts";
import { bus } from "../server/bus/index.ts";
import { db } from "../server/db/index.ts";
import { logger } from "../server/log.ts";
import { emit, outboxHandlers } from "../server/outbox/index.ts";
import {
	createHookEngine,
	dependenciesFrom,
	type HookEngine,
	pointModesFrom,
} from "@tingbok/plugin-sdk/runtime";
import { bundled } from "./bundled.ts";
import type { Transaction } from "../server/db/client.ts";
import { DELIVER_RETRY_LIMIT } from "../server/outbox/core.ts";
import { config } from "../server/startup.ts";
import { subscribeWebhooks } from "../server/webhooks/index.ts";
import { acting } from "./acting.ts";
import type { PluginTransaction } from "./actions.ts";
import { pluginDb } from "./db.ts";
import { recordPluginEvent } from "./events.ts";
import { cancelPluginJob, enqueuePluginJob } from "./queue.ts";
import {
	createDatasetRunner,
	createRegistrations,
	type DatasetRunner,
	type Registrations,
} from "@tingbok/plugin-sdk/runtime/server";

let activeOrder: readonly PluginId[] = [];

/** Sets the plugins that run, dependencies first (called when the plugin registry applies a resolution). */
export function setActivePlugins(order: readonly PluginId[]): void {
	activeOrder = order;
}

/** The plugins that run, dependencies first: the browser runtime is built from them. */
export function activePluginIds(): readonly PluginId[] {
	return activeOrder;
}

/** Audits an `after` hook whose delivery is dead (its last attempt failed), on the instance's pool. */
export async function recordDeadLetter(
	details: Parameters<typeof auditHookFailed>[1],
): Promise<void> {
	await auditHookFailed(db(), details);
}

/** The bundled manifests, as the engine reads a plugin's hook points and dependencies. */
const manifests = () => bundled.map((entry) => entry.manifest);

/** The instance's engine. Its `after` handlers are outbox handlers; a dead one is audited. */
export const hookEngine: HookEngine<Transaction> =
	createHookEngine<Transaction>({
		acting,
		activeOrder: () => activeOrder,
		pluginPointModes: pointModesFrom(manifests),
		dependenciesOf: dependenciesFrom(manifests),
		afterHandler: (name, event, deliver) => {
			if (!outboxHandlers.get(name)) {
				outboxHandlers.register({
					name,
					events: [event],
					handle: (received, attempt) =>
						deliver(received.payload, attempt.attempt, received.id),
				});
			}
		},
		// A plugin's own points are fired in the plugin's transaction, whose role may only write its `_outbox`.
		emit: (tx, event) =>
			event.name.startsWith("core:")
				? emit(tx, event)
				: recordPluginEvent(tx as never, event),
		log: logger,
		retryLimit: DELIVER_RETRY_LIMIT,
		onDeadLetter: recordDeadLetter,
	});

/**
 * Connects `getTimezone()` to the `time.timezone` resolve hook: a protocol, a meeting type or a user
 * may get its own zone from a plugin. The result is validated by `getTimezone`.
 */
export function connectTimezoneHook(
	engine: HookEngine<Transaction> = hookEngine,
): void {
	setTimezoneResolver({
		resolve: (ctx) =>
			engine.core.run("time.timezone", {
				protocolId: ctx.protocol?.id,
				typeId: ctx.meetingType?.id,
				userId: ctx.user?.id,
			}),
		onInvalid: (zone) => {
			logger.warn(
				{ zone },
				"A time.timezone hook returned an invalid time zone; the instance zone is used",
			);
		},
	});
}

/**
 * The instance's server registrations of plugins (actions, routes, jobs, events). Only the active
 * plugins' registrations run; enqueueing and the webhook subscription go through this instance's queue
 * and the outbox handler registry.
 */
export const registrations: Registrations = createRegistrations({
	isActive: (plugin) => activeOrder.includes(plugin),
	recordEvent: recordPluginEvent,
	signalLive: (tx, key) =>
		bus().publish(tx as unknown as Transaction, "live", key),
	subscribeEvent: subscribeWebhooks,
	asSystem: acting.asSystem,
	enqueue: enqueuePluginJob,
	cancelQueued: cancelPluginJob,
});

/** Runs a transaction on a plugin's own connection. */
export const runInPluginTransaction: PluginTransaction = (plugin, fn) =>
	pluginDb(config(), plugin).transaction(fn);

/**
 * The data sets of the active plugins (`ctx.datasets`, ADR 0072), for core's retention, bulk export, import
 * and person export. Each handler runs in a transaction on its plugin's own connection.
 */
export const datasets: DatasetRunner = createDatasetRunner({
	registrations,
	transact: (plugin, fn) =>
		acting.asSystem(() => runInPluginTransaction(plugin, fn)),
	bind: acting.bind,
	reasons: {
		invalid: m.ui_dataset_record_invalid,
		duplicate: m.ui_dataset_record_duplicate,
	},
});

/**
 * Checks a bearer token for plugin routes: accepted with the actor of an API key that is active now
 * and within its budget; refused for an unknown, revoked or expired key (401); limited when the key is
 * over its budget (429). An accepted use is audited with the request's address.
 */
export const verifyApiToken = (
	token: string,
	request: AuditRequest,
): Promise<KeyCheck> => verifyApiKey(db(), token, request);
