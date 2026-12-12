import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginId } from "@tingbok/plugin-sdk";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { type Config, dbConnectionOptions } from "../server/config.ts";
import { connect, type Transaction } from "../server/db/client.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { relayEvent } from "../server/outbox/core.ts";
import {
	type RecordEvent,
	pluginPassword,
	pluginSchemaName,
	provisionPlugin,
	relayPluginEvents,
} from "./db.ts";

/*
 * A deployment with a separate migrating login: the app login serves requests and relays the
 * plugins' events, while the migrating login owns the plugin schemas. It is its own file, so its
 * database holds only the plugins of this test.
 */
const database = await useTestDatabase();
const appRole = `tingbok_app_${randomBytes(4).toString("hex")}`;
const appPassword = randomBytes(12).toString("hex");
// raw-sql: creates the app login and its grants on the scratch database, as a deployment does.
await database.sql.unsafe(
	`CREATE ROLE "${appRole}" LOGIN PASSWORD '${appPassword}'`,
);
// raw-sql: the app login reads and writes the core tables (migrations grant this on a real start).
await database.sql.unsafe(
	`GRANT USAGE ON SCHEMA public TO "${appRole}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${appRole}"`,
);
const config: Config = configFor(database, {
	DB_USER: appRole,
	DB_PASSWORD: appPassword,
	DB_MIGRATE_USER: database.env.DB_USER!,
	DB_MIGRATE_PASSWORD: database.env.DB_PASSWORD!,
});
await migrateDatabase(config.db);

/** A folder of migrations, `name` → SQL, as the plugin build lists it. */
function migrations(files: Record<string, string>): string {
	const folder = mkdtempSync(join(tmpdir(), "tingbok-plugin-migrations-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(folder, name));
		writeFileSync(join(folder, name, "migration.sql"), text);
	}
	return folder;
}

/** A login as the plugin's role, with its schema as the search path. */
function asPlugin(cfg: Config, id: PluginId) {
	const { host, port, database: name, ssl } = dbConnectionOptions(cfg.db);
	return postgres({
		host,
		port,
		database: name,
		ssl,
		username: pluginSchemaName(id),
		password: pluginPassword(cfg.settingsEncryptionKey.reveal(), id),
		max: 1,
		onnotice: () => {},
		connection: { search_path: pluginSchemaName(id) },
	});
}

const jobs = { enqueue: async () => null } as unknown as Parameters<
	typeof relayEvent
>[2];
const record: RecordEvent = (tx: Transaction, event) =>
	relayEvent(tx, event, jobs);

describe("a separate app login", () => {
	it("provisions the plugin as the migrating login and grants the app its outbox and audit tables only", async () => {
		const shared = migrations({
			"20261206120000_shared": "CREATE TABLE shared (id integer PRIMARY KEY);",
		});
		expect(await provisionPlugin(config, "fixture:shared", shared)).toEqual({
			applied: 1,
			version: 1,
		});
		const grants = await database.sql`
			SELECT table_name, privilege_type FROM information_schema.role_table_grants
			WHERE table_schema = 'plugin_fixture_shared' AND grantee = ${appRole}
			ORDER BY table_name, privilege_type`;
		expect(grants).toEqual([
			{ table_name: "_audit", privilege_type: "DELETE" },
			{ table_name: "_audit", privilege_type: "SELECT" },
			{ table_name: "_outbox", privilege_type: "DELETE" },
			{ table_name: "_outbox", privilege_type: "SELECT" },
			{ table_name: "_outbox", privilege_type: "UPDATE" },
		]);
	});

	it("relays the plugin's events through the app login", async () => {
		const role = asPlugin(config, "fixture:shared");
		try {
			await role.unsafe(
				"INSERT INTO _outbox (name, payload) VALUES ($1, '{}')",
				["fixture:app-relay"],
			);
		} finally {
			await role.end();
		}
		const app = connect(dbConnectionOptions(config.db), 1);
		try {
			await relayPluginEvents(app.db, record);
			const rows = await database.sql`
				SELECT 1 FROM event_outbox WHERE name = 'fixture:app-relay'`;
			expect(rows).toHaveLength(1);
			// raw-sql: probes that the app login cannot read the plugin's own table.
			await expect(
				app.db.execute(sql`SELECT 1 FROM plugin_fixture_shared.shared`),
			).rejects.toHaveProperty(
				"cause.message",
				expect.stringMatching(/permission denied/),
			);
		} finally {
			await app.close();
		}
	});
});
