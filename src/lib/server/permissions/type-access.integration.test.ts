import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, meetingTypeAccess } from "../db/schema/meeting-types.ts";
import { filterCondition } from "./filter.ts";
import { loadTypeAccess } from "./type-access.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

// raw-sql: two types with access lists, written as an admin would.
const [board, open] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true), ('Open', 'OP', false) RETURNING id`;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${board!.id}, 'public', 'member'),
		(${board!.id}, 'public', '/board/members'),
		(${board!.id}, 'manage', 'Chair')`;

describe("the meeting type access tables", () => {
	it("accept each group once per list and level, and only the four levels", async () => {
		await expect(
			// raw-sql: a duplicate row the primary key must reject.
			database.sql`INSERT INTO meeting_type_access (type_id, level, group_name) VALUES (${board!.id}, 'manage', 'Chair')`,
		).rejects.toThrow(/meeting_type_access_pkey/);
		await expect(
			// raw-sql: a level the check constraint must reject.
			database.sql`INSERT INTO meeting_type_access (type_id, level, group_name) VALUES (${board!.id}, 'owner', 'Chair')`,
		).rejects.toThrow(/meeting_type_access_level/);
		await expect(
			// raw-sql: a list of a type that does not exist.
			database.sql`INSERT INTO meeting_type_access (type_id, level, group_name) VALUES (gen_random_uuid(), 'public', 'x')`,
		).rejects.toThrow(/foreign key/);
	});

	it("drop a deleted type's lists with it", async () => {
		// raw-sql: a type with one list entry, then deleted.
		const [gone] =
			await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Gone', 'GN') RETURNING id, anonymous_read`;
		expect(gone!.anonymous_read).toBe(false);
		await database.sql`INSERT INTO meeting_type_access (type_id, level, group_name) VALUES (${gone!.id}, 'internal', 'x')`;
		await database.sql`DELETE FROM meeting_type WHERE id = ${gone!.id}`;
		// raw-sql: counts what is left of it.
		const [left] =
			await database.sql`SELECT count(*)::int AS n FROM meeting_type_access WHERE type_id = ${gone!.id}`;
		expect(left).toEqual({ n: 0 });
		expect(
			getTableConfig(meetingTypeAccess).foreignKeys.map((key) => [
				key.reference().foreignTable,
				key.onDelete,
			]),
		).toEqual([[meetingType, "cascade"]]);
	});
});

describe("loadTypeAccess", () => {
	it("loads every type's lists verbatim, empty lists included", async () => {
		const loaded = await loadTypeAccess(db);
		expect(loaded.size).toBe(2);
		const boardAccess = loaded.get(board!.id)!;
		expect(boardAccess.anonymousRead).toBe(true);
		expect([...boardAccess.lists.public].sort()).toEqual([
			"/board/members",
			"member",
		]);
		expect([...boardAccess.lists.manage]).toEqual(["Chair"]);
		expect(boardAccess.lists.internal.size).toBe(0);
		expect(boardAccess.lists.editorial.size).toBe(0);
		const openAccess = loaded.get(open!.id)!;
		expect(openAccess.anonymousRead).toBe(false);
		expect(Object.values(openAccess.lists).map((list) => list.size)).toEqual([
			0, 0, 0, 0,
		]);
	});
});

describe("filterCondition", () => {
	const typeIdsWhere = async (
		filter: Parameters<typeof filterCondition>[0],
		published?: boolean,
	) =>
		(
			await db
				.select({ id: meetingType.id })
				.from(meetingType)
				.where(
					filterCondition(filter, {
						typeId: meetingType.id,
						// Stands in for a protocol's status column.
						published:
							published === undefined
								? undefined
								: eq(meetingType.anonymousRead, published),
					}),
				)
		)
			.map((row) => row.id)
			.sort();

	it("selects the rows each filter kind admits", async () => {
		const both = [board!.id, open!.id].sort();
		expect(await typeIdsWhere({ kind: "all" })).toEqual(both);
		expect(await typeIdsWhere({ kind: "none" })).toEqual([]);
		expect(await typeIdsWhere({ kind: "types", typeIds: [open!.id] })).toEqual([
			open!.id,
		]);
		expect(await typeIdsWhere({ kind: "types", typeIds: [] })).toEqual([]);
		expect(
			await typeIdsWhere({ kind: "published", typeIds: both }, true),
		).toEqual([board!.id]);
		expect(
			await typeIdsWhere({ kind: "published", typeIds: [] }, true),
		).toEqual([]);
	});

	it("admits nothing for a published filter when the query cannot tell what is published", async () => {
		expect(
			await typeIdsWhere({ kind: "published", typeIds: [board!.id] }),
		).toEqual([]);
	});
});
