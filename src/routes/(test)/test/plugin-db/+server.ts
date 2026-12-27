import { error, json } from "@sveltejs/kit";
import type { PluginId } from "@tingbok/plugin-sdk";
import { sql } from "drizzle-orm";
import {
	pluginDb,
	provisionPlugin,
	relayPluginEvents,
} from "#lib/plugin-runtime/db.ts";
import { recordPluginEvent } from "#lib/plugin-runtime/events.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { config } from "#lib/server/startup.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/** The payloads of each observed plugin event, by event name. */
const observed: Record<string, unknown[]> = {};

/**
 * Test-only. `?op=provision&id=…&folder=…` provisions a plugin (its schema, login and migrations) on
 * this instance. `?op=emit&id=…&name=…&n=…` writes events into the plugin's outbox through its own
 * pool, as a plugin does; `?op=record` does so with the host's signal to the relay. `?op=relay` relays the pending events to the core outbox once.
 */
async function handle(url: URL) {
	const id = url.searchParams.get("id") as PluginId;
	switch (url.searchParams.get("op")) {
		case "provision": {
			const result = await provisionPlugin(
				config(),
				id,
				url.searchParams.get("folder") ?? "",
			);
			return json({ ...result, marker: MARKER });
		}
		case "emit": {
			const name = url.searchParams.get("name") ?? "fixture:multi.ping";
			const count = Number(url.searchParams.get("n") ?? "1");
			await pluginDb(config(), id).transaction(async (tx) => {
				for (let i = 0; i < count; i++) {
					// raw-sql: a plugin writes its own event with a statement of its own.
					await tx.execute(
						sql`INSERT INTO _outbox (name, payload) VALUES (${name}, ${JSON.stringify({ i })}::text::jsonb)`,
					);
				}
			});
			return json({ emitted: count, marker: MARKER });
		}
		case "record": {
			// As the host does for a plugin's hook points and events: the relay is told in the same transaction.
			const name = url.searchParams.get("name") ?? "";
			const count = Number(url.searchParams.get("n") ?? "1");
			await pluginDb(config(), id).transaction(async (tx) => {
				for (let i = 0; i < count; i++) {
					await recordPluginEvent(tx, { name, payload: { i } });
				}
			});
			return json({ recorded: count, marker: MARKER });
		}
		case "observe": {
			const name = url.searchParams.get("name") ?? "";
			if (observed[name] === undefined) {
				observed[name] = [];
				hookEngine.hooksFor(id).after(name as never, (payload: unknown) => {
					observed[name]!.push(payload);
				});
			}
			return json({ observing: name, marker: MARKER });
		}
		case "observed":
			return json({
				events: observed[url.searchParams.get("name") ?? ""] ?? [],
				marker: MARKER,
			});
		case "relay":
			return json({ relayed: await relayPluginEvents(), marker: MARKER });
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
