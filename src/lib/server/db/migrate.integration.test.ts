import { cpSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configFor, useTestRole } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	APP_PRIVILEGES,
	coreTables,
	MIGRATION_LOCK,
	migrateDatabase,
} from "./migrate.ts";
import { codeSchemaVersion, MIGRATIONS_FOLDER } from "./schema-status.ts";

const migrations = readdirSync(MIGRATIONS_FOLDER).sort();

/** A copy of the migrations folder with only the first `count` migrations. */
function firstMigrations(count: number): string {
	const folder = mkdtempSync(join(tmpdir(), "tingbok-migrations-"));
	for (const name of migrations.slice(0, count)) {
		cpSync(join(MIGRATIONS_FOLDER, name), join(folder, name), {
			recursive: true,
		});
	}
	return folder;
}

const tables = async (database: { sql: import("postgres").Sql }) =>
	// raw-sql: reads the catalog of the scratch database.
	(
		await database.sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
	).map((row) => row.tablename as string);

describe("migrateDatabase from scratch", async () => {
	const database = await useTestDatabase();

	it("creates every core table and the compatibility record", async () => {
		const result = await migrateDatabase(configFor(database).db);
		expect(result).toEqual({
			applied: codeSchemaVersion(),
			version: codeSchemaVersion(),
		});
		expect(await tables(database)).toEqual([...coreTables()].sort());
		// raw-sql: checks the record the second migration inserts.
		expect(await database.sql`SELECT * FROM schema_version`).toEqual([
			{ id: true, compatible_from: 0 },
		]);
	});

	it("changes nothing when run again", async () => {
		expect(await migrateDatabase(configFor(database).db)).toEqual({
			applied: 0,
			version: codeSchemaVersion(),
		});
	});

	it("keeps the database to one compatibility record", async () => {
		// raw-sql: a deliberately violating insert.
		await expect(
			database.sql`INSERT INTO schema_version (id) VALUES (false)`,
		).rejects.toThrow(/schema_version_one_row/);
	});
});

describe("migrateDatabase from the previous migration", async () => {
	const database = await useTestDatabase();

	it("applies the newest migration on top of existing data", async () => {
		const config = configFor(database).db;
		const previous = migrations.length - 1;
		expect(await migrateDatabase(config, firstMigrations(previous))).toEqual({
			applied: previous,
			version: previous,
		});
		// raw-sql: representative data written by the previous schema.
		await database.sql`INSERT INTO instance_setting (key, value) VALUES ('seo', '{"siteName":"Minutes"}')`;
		// raw-sql: a signed-in user with a groups snapshot, from before the meeting types.
		await database.sql`INSERT INTO "user" (name, email, locale) VALUES ('Ida', 'ida@example.org', 'de')`;
		await database.sql`INSERT INTO session (user_id, token, expires_at) SELECT id, 'token', now() FROM "user"`;
		await database.sql`INSERT INTO "group" (name) VALUES ('board')`;
		await database.sql`INSERT INTO user_group (user_id, group_id) SELECT u.id, g.id FROM "user" u, "group" g`;
		// raw-sql: a meeting type and a protocol indexed up to an update, as the previous schema left them.
		const [type] =
			await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
		await database.sql`INSERT INTO protocol (slug, type_id, status, indexed_up_to_id) VALUES ('bm-2026-12-24', ${type!.id}, 'in-progress', 7), ('bm-2027-01-07', ${type!.id}, 'planned', 8)`;
		expect(await migrateDatabase(config)).toEqual({
			applied: 1,
			version: migrations.length,
		});
		// raw-sql: the data survives the migration.
		expect(
			await database.sql`SELECT key, value, version FROM instance_setting`,
		).toEqual([{ key: "seo", value: { siteName: "Minutes" }, version: 1 }]);
		// raw-sql: the snapshot survives; the one meeting type is the protocol's, and it has no access lists yet.
		expect(
			await database.sql`SELECT g.name, (SELECT count(*)::int FROM meeting_type) AS types, (SELECT count(*)::int FROM meeting_type_access) AS lists FROM user_group ug JOIN "group" g ON g.id = ug.group_id`,
		).toEqual([{ name: "board", types: 1, lists: 0 }]);
		// raw-sql: the protocols are indexed as before.
		expect(
			await database.sql`SELECT indexed_up_to_id FROM protocol ORDER BY slug`,
		).toEqual([{ indexed_up_to_id: "7" }, { indexed_up_to_id: "8" }]);
		// raw-sql: the newest migration keeps people signed in, and nobody has signed in again yet to confirm a step.
		expect(await database.sql`SELECT token, confirmed_at FROM session`).toEqual(
			[{ token: "token", confirmed_at: null }],
		);
		expect(await database.sql`SELECT id FROM instance_export`).toEqual([]);
	});
});

describe("concurrent migration runs", async () => {
	const database = await useTestDatabase();

	it("apply every migration once", async () => {
		const config = configFor(database).db;
		const results = await Promise.all([
			migrateDatabase(config),
			migrateDatabase(config),
			migrateDatabase(config),
		]);
		expect(results.map((result) => result.version)).toEqual(
			Array(3).fill(codeSchemaVersion()),
		);
		expect(
			results.map((result) => result.applied).sort((a, b) => b - a),
		).toEqual([codeSchemaVersion(), 0, 0]);
		// raw-sql: Drizzle's bookkeeping table records each migration once.
		const [row] =
			await database.sql`SELECT count(*)::int AS n, count(DISTINCT name)::int AS names FROM drizzle.__drizzle_migrations`;
		expect(row).toEqual({ n: codeSchemaVersion(), names: codeSchemaVersion() });
	});

	it("wait for a run that holds the lock", async () => {
		const config = configFor(database).db;
		// raw-sql: holds the migration lock as another instance would, inside a transaction.
		const holder = database.sql.begin(async (tx) => {
			await tx`SELECT pg_advisory_lock(${MIGRATION_LOCK}::bigint)`;
			await new Promise((wake) => setTimeout(wake, 300));
			await tx`SELECT pg_advisory_unlock(${MIGRATION_LOCK}::bigint)`;
			return "released";
		});
		await new Promise((wake) => setTimeout(wake, 50));
		const order: string[] = [];
		await Promise.all([
			holder.then((value) => order.push(value)),
			migrateDatabase(config).then(() => order.push("migrated")),
		]);
		expect(order).toEqual(["released", "migrated"]);
	});
});

describe("a separate migrator login", async () => {
	const database = await useTestDatabase();
	const app = await useTestRole(database);
	const config = configFor(database, {
		DB_USER: app.name,
		DB_PASSWORD: app.password,
		DB_MIGRATE_USER: database.env.DB_USER,
		DB_MIGRATE_PASSWORD: database.env.DB_PASSWORD,
	});

	it("migrates as the migrator and grants the app login only what it needs", async () => {
		await migrateDatabase(config.db);
		// raw-sql: the app login reads and writes settings…
		await app.sql`INSERT INTO instance_setting (key, value) VALUES ('a', '1')`;
		await app.sql`UPDATE instance_setting SET value = '2' WHERE key = 'a'`;
		await app.sql`DELETE FROM instance_setting WHERE key = 'a'`;
		// …reads the schema version, but may not change it or the schema.
		expect(
			await app.sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`,
		).toEqual([{ n: codeSchemaVersion() }]);
		expect(await app.sql`SELECT compatible_from FROM schema_version`).toEqual([
			{ compatible_from: 0 },
		]);
		await expect(
			app.sql`UPDATE schema_version SET compatible_from = 9`,
		).rejects.toThrow(/permission denied/);
		await expect(app.sql`CREATE TABLE intruder (x int)`).rejects.toThrow(
			/permission denied/,
		);
		await expect(app.sql`DROP TABLE instance_setting`).rejects.toThrow(
			/must be owner/,
		);
	});

	it("re-applies the grants on every run", async () => {
		// raw-sql: simulates a privilege that drifted (granted by hand).
		await database.sql.unsafe(
			`GRANT UPDATE ON schema_version TO "${app.name}"`,
		);
		await migrateDatabase(config.db);
		await expect(
			app.sql`UPDATE schema_version SET compatible_from = 9`,
		).rejects.toThrow(/permission denied/);
	});

	it("names only core tables in APP_PRIVILEGES", () => {
		expect(
			Object.keys(APP_PRIVILEGES).filter(
				(table) => !coreTables().includes(table),
			),
		).toEqual([]);
	});
});

describe("a failing migration", async () => {
	const database = await useTestDatabase();

	it("applies none of the pending migrations", async () => {
		const folder = firstMigrations(migrations.length);
		const broken = join(folder, "99991231235959_broken");
		cpSync(join(MIGRATIONS_FOLDER, migrations[0]!), broken, {
			recursive: true,
		});
		await expect(
			migrateDatabase(configFor(database).db, folder),
		).rejects.toThrow(/Failed query: CREATE TABLE "schema_version"/);
		expect(await tables(database)).toEqual([]);
	});
});

describe("the audit log's logins", async () => {
	const database = await useTestDatabase();
	const app = await useTestRole(database);
	const purger = await useTestRole(database);
	const owner = {
		user: database.env.DB_USER,
		password: database.env.DB_PASSWORD,
	};
	const logins = {
		DB_USER: app.name,
		DB_PASSWORD: app.password,
		DB_MIGRATE_USER: owner.user,
		DB_MIGRATE_PASSWORD: owner.password,
	};
	const purgeLogin = async () =>
		// raw-sql: reads the login the migration run recorded.
		(await database.sql`SELECT login FROM audit_purge_login`)[0]!.login;

	it("let the app login add and read entries, but never change or delete them", async () => {
		await migrateDatabase(configFor(database, logins).db);
		expect(await purgeLogin()).toBe(owner.user);
		// raw-sql: what the app login may and may not do with audit entries.
		await app.sql`INSERT INTO audit_log (actor_kind, action) VALUES ('system', 'core:test.app')`;
		expect(await app.sql`SELECT action FROM audit_log`).toEqual([
			{ action: "core:test.app" },
		]);
		await expect(
			app.sql`UPDATE audit_log SET action = 'core:test.changed'`,
		).rejects.toThrow(/permission denied/);
		await expect(app.sql`DELETE FROM audit_log`).rejects.toThrow(
			/permission denied/,
		);
		await expect(app.sql`TRUNCATE audit_log`).rejects.toThrow(
			/permission denied/,
		);
		await expect(
			app.sql`UPDATE audit_purge_login SET login = ${app.name}`,
		).rejects.toThrow(/permission denied/);
	});

	it("let only a separate purge login delete, not even the owner", async () => {
		await migrateDatabase(
			configFor(database, {
				...logins,
				DB_AUDIT_PURGE_USER: purger.name,
				DB_AUDIT_PURGE_PASSWORD: purger.password,
			}).db,
		);
		expect(await purgeLogin()).toBe(purger.name);
		// raw-sql: the owner may not delete; the purge login may, and may append its own entry.
		await expect(database.sql`DELETE FROM audit_log`).rejects.toThrow(
			/append-only: DELETE/,
		);
		await purger.sql`DELETE FROM audit_log WHERE action = 'core:test.app'`;
		await purger.sql`INSERT INTO audit_log (actor_kind, action) VALUES ('system', 'core:audit.purged')`;
		await expect(
			purger.sql`UPDATE audit_log SET action = 'core:test.changed'`,
		).rejects.toThrow(/permission denied/);
		await expect(purger.sql`SELECT * FROM instance_setting`).rejects.toThrow(
			/permission denied/,
		);
	});

	it("follow the configuration when the purge login is dropped from it", async () => {
		await migrateDatabase(configFor(database, logins).db);
		expect(await purgeLogin()).toBe(owner.user);
		// raw-sql: the former purge login lost its right to delete.
		await expect(purger.sql`DELETE FROM audit_log`).rejects.toThrow(
			/append-only: DELETE/,
		);
	});
});

describe("meeting types from before their columns", async () => {
	const database = await useTestDatabase();

	it("stop the upgrade until the type is given a name", async () => {
		const config = configFor(database).db;
		const before = migrations.findIndex((name) =>
			name.endsWith("_meeting-type-columns"),
		);
		expect(await migrateDatabase(config, firstMigrations(before))).toEqual({
			applied: before,
			version: before,
		});
		// raw-sql: a meeting type as the schema before the name and short name existed wrote it.
		await database.sql`INSERT INTO meeting_type (anonymous_read) VALUES (false)`;
		await expect(migrateDatabase(config)).rejects.toThrow(
			/ADD COLUMN "name" text NOT NULL/,
		);
	});
});
