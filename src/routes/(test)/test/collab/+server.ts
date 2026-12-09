import { error, json } from "@sveltejs/kit";
import * as Y from "@y/y";
import { bus } from "#lib/server/bus/index.ts";
import { createCollabStore } from "#lib/server/collab/store.ts";
import { db } from "#lib/server/db/index.ts";
import { jobs } from "#lib/server/jobs/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/** What this process heard on `collab`, as payloads. */
const heard: string[] = [];
let listening = false;

/** The store of this instance. Attribution is recorded by P5-4; this route tests the persistence only. */
function store() {
	return createCollabStore({
		database: db(),
		bus: bus(),
		jobs: jobs(),
		recordAttribution: async () => {},
	});
}

/**
 * Test-only. `?op=append&protocol=<id>&text=<t>` appends an update that inserts `text`, and answers
 * its id. `?op=read&protocol=<id>` answers the text of the document rebuilt from the database.
 * `?op=received` lists the `collab` payloads this process heard. The multi-instance test uses them.
 */
async function handle(url: URL) {
	const op = url.searchParams.get("op");
	if (!listening) {
		listening = true;
		bus().subscribe("collab", ({ payload }) => heard.push(payload));
	}
	const protocolId = url.searchParams.get("protocol") ?? "";
	switch (op) {
		case "append": {
			const doc = new Y.Doc();
			doc.get("t").insert(0, url.searchParams.get("text") ?? "");
			const id = await store().append(protocolId, Y.encodeStateAsUpdate(doc), {
				kind: "system",
			});
			return json({ id, marker: MARKER });
		}
		case "read": {
			const { doc, upToId } = await store().load(protocolId);
			return json({ text: doc.get("t").toString(), upToId, marker: MARKER });
		}
		case "received":
			return json({ heard, marker: MARKER });
		default:
			return error(400, "Unknown op");
	}
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
