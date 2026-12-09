/*
 * A writer process for the crash test (src/lib/server/collab/crash.integration.test.ts). It appends
 * numbered edits to one protocol through the real store and prints each number once the append has
 * resolved, which is the acknowledgement. The test kills it with SIGKILL at an arbitrary moment.
 *
 * Arguments: the protocol id. The database comes from the DB_* variables the test passes.
 */
import * as Y from "@y/y";
import { connect } from "../../src/lib/server/db/client.ts";
import { createCollabStore } from "../../src/lib/server/collab/store.ts";

const [protocolId] = process.argv.slice(2);
if (!protocolId) throw new Error("A protocol id is required");

// The test passes the scratch database's DB_* variables. config.ts is not imported: Node runs this
// file by stripping types, and config.ts uses syntax that needs a compiler.
const env = process.env;
const { db } = connect(
	{
		host: env.DB_HOST ?? "",
		port: Number(env.DB_PORT),
		database: env.DB_NAME ?? "",
		username: env.DB_USER ?? "",
		password: env.DB_PASSWORD ?? "",
		ssl: env.DB_SSL === "off" ? false : { rejectUnauthorized: false },
	},
	2,
);

const store = createCollabStore({
	database: db,
	bus: { publish: async () => {} },
	jobs: { enqueue: async () => null },
	recordAttribution: async () => {},
	// The crash test checks the log, not compaction: no compaction job is due in a short run.
	compactAfter: Number.MAX_SAFE_INTEGER,
});

const doc = new Y.Doc();
const text = doc.get("t");
for (let number = 1; ; number += 1) {
	const before = Y.encodeStateVector(doc);
	text.insert(text.length, `${number},`);
	const update = Y.encodeStateAsUpdate(doc, before);
	await store.append(protocolId, update, { kind: "system" });
	process.stdout.write(`${number}\n`);
}
