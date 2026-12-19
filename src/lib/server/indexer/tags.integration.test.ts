import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import { readableTags, replaceProtocolTags } from "./tags.ts";

useLocale("en");
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

// raw-sql: two meeting types written as an admin would: a board type whose public parts every member
// reads, and a recorders' type whose protocols only the recorders read internally.
const [board] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const [records] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Records', 'RM') RETURNING id`;
const boardId = board!.id as string;
const recordsId = records!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${boardId}, 'public', 'member'),
		(${boardId}, 'internal', 'board'),
		(${recordsId}, 'internal', 'recorder')`;

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});

let counter = 0;
/** A protocol of a type with the given tags, written as the indexer writes them. */
async function protocolWith(typeId: string, tags: string[]): Promise<string> {
	counter += 1;
	// raw-sql: a protocol with a fresh slug, as the protocol table has no helper for a row alone.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status)
		VALUES (${`tags-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId}, 'in-progress')
		RETURNING id`;
	const id = row!.id as string;
	await db.transaction((tx) => replaceProtocolTags(tx, id, tags));
	return id;
}

const actorWith = (...groups: string[]): Actor => ({
	kind: "user",
	id: "reader",
	groups: new Set(groups),
});

describe("replacing a protocol's tags", () => {
	it("keeps exactly the tags written last, and none for an empty list", async () => {
		const id = await protocolWith(boardId, ["alpha", "beta"]);
		await db.transaction((tx) => replaceProtocolTags(tx, id, ["gamma"]));
		// raw-sql: reads the rows the indexer wrote, to check that the replacement removed the old ones.
		const rows = await database.sql`
			SELECT tag FROM protocol_tag WHERE protocol_id = ${id} ORDER BY tag`;
		expect(rows.map((row) => row.tag)).toEqual(["gamma"]);

		await db.transaction((tx) => replaceProtocolTags(tx, id, []));
		const after = await database.sql`
			SELECT tag FROM protocol_tag WHERE protocol_id = ${id}`;
		expect(after).toEqual([]);
	});
});

describe("the tags a reader may complete", () => {
	it("lists the distinct tags of the protocols the reader may read internally, sorted", async () => {
		await protocolWith(boardId, ["zeta", "alpha"]);
		await protocolWith(boardId, ["alpha"]);
		await protocolWith(recordsId, ["minutes-only"]);

		const tags = await readableTags(db, policy, actorWith("board"));
		expect(tags).toContain("alpha");
		expect(tags).toContain("zeta");
		expect(tags.filter((tag) => tag === "alpha")).toHaveLength(1);
		expect(tags).not.toContain("minutes-only");
		expect([...tags]).toEqual([...tags].sort());
	});

	it("shows a recorder the tags of the recorders' type too", async () => {
		const tags = await readableTags(db, policy, actorWith("recorder"));
		expect(tags).toContain("minutes-only");
		expect(tags).not.toContain("zeta");
	});

	it("shows a member, who reads only the public part, none of the internal types' tags", async () => {
		const tags = await readableTags(db, policy, actorWith("member"));
		expect(tags).not.toContain("minutes-only");
		expect(tags).not.toContain("zeta");
	});

	it("gives an anonymous caller no tags", async () => {
		const tags = await readableTags(db, policy, { kind: "anonymous" });
		expect(tags).toEqual([]);
	});

	it("caps the list at the limit", async () => {
		const tags = await readableTags(db, policy, actorWith("board"), 1);
		expect(tags).toHaveLength(1);
	});
});
