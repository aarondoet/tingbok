import { error, json } from "@sveltejs/kit";
import * as v from "valibot";
import { bus, cached } from "#lib/server/bus/index.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import {
	defineInstanceSetting,
	readInstanceSetting,
	writeInstanceSetting,
} from "#lib/server/db/instance-settings.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

const VALUE = defineInstanceSetting("test:bus", v.string(), "");
const TOPIC = "test:bus";

/** How often this process loaded the value from the database (a cache hit does not load). */
let loads = 0;
/** What this process heard on `collab`. */
const heard: { payload: string; own: boolean }[] = [];
let listening = false;

/**
 * Test-only. `?op=read` answers the value, cached for ten minutes unless a `cache` message for the
 * topic `test:bus` drops it. `?op=write&value=x` stores a value and publishes that message in the
 * same transaction; `?op=rollback&value=x` does the same and then rolls the transaction back.
 * `?op=send&payload=x` sends a `collab` message; `?op=received` lists what this process heard on
 * `collab`. The multi-instance test uses them to see the bus across instances.
 */
async function handle(url: URL) {
	const op = url.searchParams.get("op");
	const value = url.searchParams.get("value") ?? "";
	if (!listening) {
		listening = true;
		bus().subscribe("collab", ({ payload, own }) =>
			heard.push({ payload, own }),
		);
	}
	switch (op) {
		case "read": {
			const stored = await cached(
				"test:bus",
				async () => {
					loads += 1;
					return (await readInstanceSetting(db(), VALUE)).value;
				},
				{ invalidatedBy: TOPIC, ttl: { minutes: 10 } },
			);
			return json({ value: stored, loads, marker: MARKER });
		}
		case "write":
		case "rollback":
			try {
				await transaction(async (tx) => {
					await writeInstanceSetting(tx, VALUE, value);
					await bus().publish(tx, "cache", TOPIC);
					if (op === "rollback") throw new Error("rolled back");
				});
			} catch (failure) {
				if (op === "write") throw failure;
			}
			return json({ ok: true, marker: MARKER });
		case "send":
			await bus().publishNow("collab", url.searchParams.get("payload") ?? "");
			return json({ ok: true, marker: MARKER });
		case "received":
			return json({ heard, marker: MARKER });
		default:
			return error(400, "Unknown op");
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
