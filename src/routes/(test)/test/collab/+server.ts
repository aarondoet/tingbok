import { error, json } from "@sveltejs/kit";
import * as Y from "@y/y";
import { bus } from "#lib/server/bus/index.ts";
import { blame, recordAttribution } from "#lib/server/collab/attribution.ts";
import { compactProtocol } from "#lib/server/collab/compaction.ts";
import { createCollabStore } from "#lib/server/collab/store.ts";
import { db } from "#lib/server/db/index.ts";
import { jobs } from "#lib/server/jobs/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/** What this process heard on `collab`, as payloads. */
const heard: string[] = [];
let listening = false;

/** The store of this instance: the real recorder, so every update is attributed. */
function store() {
	return createCollabStore({
		database: db(),
		bus: bus(),
		jobs: jobs(),
		recordAttribution,
	});
}

/**
 * Test-only. `?op=append&protocol=<id>&text=<t>` appends an update that inserts `text`, and answers
 * its id. `&key=source` writes the protocol's source text (the document's Markdown) instead of the
 * test text `t`; `read` takes the same key. `&at=end` inserts after the text there is. `&user=<id>` makes the author that user (an authenticated connection), otherwise the server
 * is the author. `&client=<n>` sets the client ID of the update. `?op=compact&protocol=<id>` merges the log.
 * `?op=read&protocol=<id>` answers the text of the document rebuilt from the database.
 * `?op=blame&protocol=<id>` answers the segments of the current text with their authors.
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
			const client = url.searchParams.get("client");
			if (client) doc.clientID = Number(client);
			const key = url.searchParams.get("key") ?? "t";
			const text = url.searchParams.get("text") ?? "";
			let update: Uint8Array;
			if (url.searchParams.get("at") === "end") {
				// Inserts after the text there is: an insert into an empty document could land before it.
				const { doc: current } = await store().load(protocolId);
				const before = Y.encodeStateVector(current);
				Y.applyUpdate(doc, Y.encodeStateAsUpdate(current));
				doc.get(key).insert(doc.get(key).length, text);
				update = Y.encodeStateAsUpdate(doc, before);
			} else {
				doc.get(key).insert(0, text);
				update = Y.encodeStateAsUpdate(doc);
			}
			const user = url.searchParams.get("user");
			const id = await store().append(
				protocolId,
				update,
				user ? { kind: "user", userId: user } : { kind: "system" },
			);
			return json({ id, marker: MARKER });
		}
		case "compact": {
			const merged = await compactProtocol(db(), protocolId);
			return json({ merged, marker: MARKER });
		}
		case "read": {
			const { doc, upToId } = await store().load(protocolId);
			const key = url.searchParams.get("key") ?? "t";
			return json({ text: doc.get(key).toString(), upToId, marker: MARKER });
		}
		case "blame": {
			const segments = await blame(
				{ database: db(), load: (id) => store().load(id) },
				protocolId,
				"t",
			);
			return json({
				segments: segments.map((segment) => ({
					text: segment.text,
					author: segment.author,
					at: segment.at?.toString() ?? null,
				})),
				marker: MARKER,
			});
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
