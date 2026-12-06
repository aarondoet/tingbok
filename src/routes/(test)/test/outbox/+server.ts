import { error, json } from "@sveltejs/kit";
import { transaction } from "#lib/server/db/index.ts";
import { emit, outboxHandlers } from "#lib/server/outbox/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/** The ids of the events this process handled. */
const handled: string[] = [];
let registered = false;

/**
 * Test-only. `?op=register` registers a handler for `test:outbox.ping` on this instance (every
 * instance needs it before events are emitted, as in a real deployment). `?op=emit&n=3` emits n
 * events in one transaction and `?op=rollback` emits one and rolls the transaction back, both
 * answering the event ids. `?op=handled` lists the ids this process handled. The multi-instance
 * test emits through one instance and expects every event handled once across both.
 */
async function handle(url: URL) {
	switch (url.searchParams.get("op")) {
		case "register":
			if (!registered) {
				registered = true;
				outboxHandlers.register({
					name: "test:outbox-record",
					events: ["test:outbox.ping"],
					handle: async (event) => {
						handled.push(event.id);
					},
				});
			}
			return json({ registered, marker: MARKER });
		case "emit": {
			const count = Number(url.searchParams.get("n") ?? "1");
			const ids = await transaction(async (tx) => {
				const created: string[] = [];
				for (let i = 0; i < count; i++) {
					created.push(
						await emit(tx, { name: "test:outbox.ping", payload: { i } }),
					);
				}
				return created;
			});
			return json({ ids, marker: MARKER });
		}
		case "rollback": {
			let id = "";
			try {
				await transaction(async (tx) => {
					id = await emit(tx, { name: "test:outbox.ping", payload: {} });
					throw new Error("rolled back");
				});
			} catch {
				// The rollback is the point.
			}
			return json({ ids: [id], marker: MARKER });
		}
		case "handled":
			return json({ ids: handled, marker: MARKER });
		default:
			return error(400);
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
