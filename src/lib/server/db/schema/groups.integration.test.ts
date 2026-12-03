import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { migrateDatabase } from "../migrate.ts";
import { user } from "./auth.ts";
import { group, userGroup, userGroupSync } from "./groups.ts";

const database = await useTestDatabase();
await migrateDatabase(configFor(database).db);

describe("the group snapshot tables", () => {
	it("keep group names unique and verbatim, from the sso source only", async () => {
		// raw-sql: inserts that the constraints must accept or reject.
		await database.sql`INSERT INTO "group" (name) VALUES ('/board/members'), ('Board')`;
		await expect(
			database.sql`INSERT INTO "group" (name) VALUES ('/board/members')`,
		).rejects.toThrow(/unique/);
		await expect(
			database.sql`INSERT INTO "group" (name, source) VALUES ('local', 'local')`,
		).rejects.toThrow(/group_source/);
		// raw-sql: reads the stored names back.
		expect(
			(
				await database.sql`SELECT name, source FROM "group" ORDER BY name COLLATE "C"`
			).map((row) => `${row.source}:${row.name}`),
		).toEqual(["sso:/board/members", "sso:Board"]);
	});

	it("remove a deleted user's snapshot and sync record", async () => {
		// raw-sql: a user with one group and a sync record, then deleted.
		const [user] =
			await database.sql`INSERT INTO "user" (name, email, locale) VALUES ('Ida', 'ida@example.org', 'en') RETURNING id`;
		const [group] =
			await database.sql`INSERT INTO "group" (name) VALUES ('member') RETURNING id`;
		await database.sql`INSERT INTO user_group (user_id, group_id) VALUES (${user!.id}, ${group!.id})`;
		await expect(
			database.sql`INSERT INTO user_group (user_id, group_id) VALUES (${user!.id}, ${group!.id})`,
		).rejects.toThrow(/user_group_pkey/);
		await database.sql`INSERT INTO user_group_sync (user_id, refreshed_at) VALUES (${user!.id}, now())`;
		await database.sql`DELETE FROM "user" WHERE id = ${user!.id}`;
		// raw-sql: counts what is left.
		const [left] =
			await database.sql`SELECT (SELECT count(*) FROM user_group)::int AS groups, (SELECT count(*) FROM user_group_sync)::int AS syncs`;
		expect(left).toEqual({ groups: 0, syncs: 0 });
	});
});

describe("the group snapshot schema", () => {
	it("declares the cascading foreign keys to the user and the group", () => {
		const targets = [
			...getTableConfig(userGroup).foreignKeys,
			...getTableConfig(userGroupSync).foreignKeys,
		].map((key) => [key.reference().foreignTable, key.onDelete]);
		expect(targets).toEqual([
			[user, "cascade"],
			[group, "cascade"],
			[user, "cascade"],
		]);
	});
});
