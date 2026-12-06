/*
 * The instance's hooks engine (docs/adr/0033-hooks-engine.md). Core's call sites and the plugins of this instance fire
 * and register hooks through it. Its registrations are configuration, identical on every instance;
 * the plugins that run come from the plugin registry (`setActivePlugins`, P3-9). Until a resolution
 * is applied, only core's hooks run.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { setTimezoneResolver } from "#lib/time/timezone.ts";
import { auditHookFailed } from "../server/audit/core.ts";
import { db } from "../server/db/index.ts";
import { logger } from "../server/log.ts";
import { emit, outboxHandlers } from "../server/outbox/index.ts";
import { createHookEngine, type HookEngine } from "./hooks.ts";

let activeOrder: readonly PluginId[] = [];

/** Sets the plugins that run, dependencies first (called when the plugin registry applies a resolution). */
export function setActivePlugins(order: readonly PluginId[]): void {
	activeOrder = order;
}

/** Audits an `after` hook whose delivery is dead (its last attempt failed), on the instance's pool. */
export async function recordDeadLetter(
	details: Parameters<typeof auditHookFailed>[1],
): Promise<void> {
	await auditHookFailed(db(), details);
}

/** The instance's engine. Its `after` handlers are outbox handlers; a dead one is audited. */
export const hookEngine: HookEngine = createHookEngine({
	activeOrder: () => activeOrder,
	handlers: outboxHandlers,
	emit,
	onDeadLetter: recordDeadLetter,
});

/**
 * Connects `getTimezone()` to the `time.timezone` resolve hook: a protocol, a meeting type or a user
 * may get its own zone from a plugin. The result is validated by `getTimezone`.
 */
export function connectTimezoneHook(engine: HookEngine = hookEngine): void {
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
