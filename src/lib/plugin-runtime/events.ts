/*
 * The events plugins emit, on their way to the core outbox. An event is written to the plugin's own `_outbox` in
 * the plugin's transaction, and the same transaction tells every instance that one waits: the relay job (`db.ts`)
 * then moves it at once. The signal carries nothing and may be lost; the relay's schedule finds what it missed.
 */
import { emitInPluginOutbox } from "@tingbok/plugin-sdk/runtime/database";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { bus } from "../server/bus/index.ts";
import type { Transaction } from "../server/db/client.ts";
import { jobs } from "../server/jobs/index.ts";
import { logger } from "../server/log.ts";
import { PLUGIN_RELAY_JOB } from "./db.ts";

/** One queued relay covers every event committed before it runs, whichever instances ask for it. */
const RELAY_KEY = "relay";

/** Records an event of a plugin in the plugin's transaction. */
export async function recordPluginEvent(
	tx: PluginDb,
	event: { name: string; payload: unknown },
): Promise<void> {
	await emitInPluginOutbox(tx, event);
	// The plugin's connection goes to the same database, so its commit sends the signal.
	await bus().publish(tx as unknown as Transaction, "plugin-events", "");
}

async function wakeRelay(): Promise<void> {
	try {
		await jobs().enqueue(PLUGIN_RELAY_JOB, {}, { singletonKey: RELAY_KEY });
	} catch (error) {
		logger.warn(
			{ err: error },
			"Could not queue the relay of the plugins' events; its schedule delivers them",
		);
	}
}

/** Lets this instance queue the relay whenever a plugin's event commits on any instance. */
export function startPluginRelay(): void {
	bus().subscribe("plugin-events", () => void wakeRelay());
}
