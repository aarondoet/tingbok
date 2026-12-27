import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginId } from "@tingbok/plugin-sdk";
import { sql } from "drizzle-orm";
import { emitInPluginOutbox } from "@tingbok/plugin-sdk/runtime/database";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { auditPluginPurged } from "../server/audit/core.ts";
import { type Config, dbConnectionOptions } from "../server/config.ts";
import { connect, type Transaction } from "../server/db/client.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { relayEvent } from "../server/outbox/core.ts";
import {
	closePluginPools,
	PluginDatabaseError,
	pluginDb,
	pluginPassword,
	pluginSchemaName,
	provisionPlugin,
	pluginSchemas,
	purgePlugin,
	type RecordEvent,
	pluginIdOfSchema,
	relayPluginAudit,
	relayPluginEvents,
} from "./db.ts";

const database = await useTestDatabase();
const config = configFor(database);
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

const items = migrations({
	"20261206120000_items":
		"CREATE TABLE items (id integer PRIMARY KEY, label text NOT NULL);",
	"20261207120000_label-index": "CREATE INDEX items_label ON items (label);",
});

/** A login as the plugin's role, with its schema as the search path, as the plugin pool sets it. */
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

/** Emits events from the plugin's login, as the plugin would in its own transaction. */
async function emitAs(
	cfg: Config,
	id: PluginId,
	names: string[],
	payload = "{}",
): Promise<void> {
	const role = asPlugin(cfg, id);
	try {
		await role.begin(async (tx) => {
			for (const name of names) {
				await tx.unsafe(
					"INSERT INTO _outbox (name, payload) VALUES ($1, $2::jsonb)",
					[name, payload],
				);
			}
		});
	} finally {
		await role.end();
	}
}

const core = connect(dbConnectionOptions(config.db), 2);
const jobs = { enqueue: async () => null } as unknown as Parameters<
	typeof relayEvent
>[2];
const record: RecordEvent = (tx: Transaction, event) =>
	relayEvent(tx, event, jobs);

afterAll(async () => {
	await closePluginPools();
	await core.close();
});

async function tablesIn(schema: string): Promise<string[]> {
	const rows = await database.sql`
		SELECT tablename FROM pg_tables WHERE schemaname = ${schema} ORDER BY tablename`;
	return rows.map((row) => row.tablename as string);
}

/** The id of the plugin's pending event with this name (the outbox is ordered by id). */
async function pendingId(schema: string, name: string): Promise<string> {
	const rows = await database.sql.unsafe(
		`SELECT id FROM "${schema}"."_outbox" WHERE name = $1`,
		[name],
	);
	return rows[0]!.id as string;
}

async function eventsNamed(name: string): Promise<{ id: string }[]> {
	const rows = await database.sql`
		SELECT id FROM event_outbox WHERE name = ${name} ORDER BY id`;
	return rows.map((row) => ({ id: row.id as string }));
}

describe("provisioning", () => {
	it("creates the schema, the login role and the outbox, and applies the migrations", async () => {
		const result = await provisionPlugin(config, "fixture:items", items);
		expect(result).toEqual({ applied: 2, version: 2 });
		expect(await tablesIn("plugin_fixture_items")).toEqual([
			"_audit",
			"_migrations",
			"_outbox",
			"items",
		]);
		const [role] = await database.sql`
			SELECT rolcanlogin, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles
			WHERE rolname = 'plugin_fixture_items'`;
		expect(role).toEqual({
			rolcanlogin: true,
			rolsuper: false,
			rolcreaterole: false,
			rolcreatedb: false,
		});
	});

	it("applies nothing when the plugin is already migrated", async () => {
		expect(await provisionPlugin(config, "fixture:items", items)).toEqual({
			applied: 0,
			version: 2,
		});
	});

	it("applies only the migrations added since the last run (an upgrade)", async () => {
		const upgraded = migrations({
			"20261206120000_items":
				"CREATE TABLE items (id integer PRIMARY KEY, label text NOT NULL);",
			"20261207120000_label-index":
				"CREATE INDEX items_label ON items (label);",
			"20261208120000_count":
				"ALTER TABLE items ADD COLUMN count integer NOT NULL DEFAULT 0;",
		});
		expect(await provisionPlugin(config, "fixture:items", upgraded)).toEqual({
			applied: 1,
			version: 3,
		});
	});

	it("keeps a failing migration out entirely and reports it", async () => {
		const broken = migrations({
			"20261206120000_ok": "CREATE TABLE ok_table (id integer);",
			"20261207120000_broken":
				"CREATE TABLE half_done (id integer); SELECT * FROM missing_table;",
		});
		const error = await provisionPlugin(config, "fixture:broken", broken).catch(
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(PluginDatabaseError);
		expect((error as Error).message).toMatch(/stays disabled/);
		expect(await tablesIn("plugin_fixture_broken")).toEqual([
			"_audit",
			"_migrations",
			"_outbox",
		]);
	});

	it("reports a migrations folder that does not exist", async () => {
		await expect(
			provisionPlugin(config, "fixture:missing", "/nonexistent/migrations"),
		).rejects.toBeInstanceOf(PluginDatabaseError);
	});

	it("upgrades an outbox whose name check predates the '/<event>' names", async () => {
		await provisionPlugin(config, "fixture:old", items);
		// The check as P3-5 created it: no `/<event>` part.
		await database.sql.unsafe(
			`ALTER TABLE plugin_fixture_old."_outbox" DROP CONSTRAINT "_outbox_name", ADD CONSTRAINT "_outbox_name" CHECK (name ~ '^[a-z][a-z0-9-]*:[a-z][a-z0-9.-]*$')`,
		);
		await expect(
			emitAs(config, "fixture:old", ["fixture:old/task-done"]),
		).rejects.toThrow();
		await provisionPlugin(config, "fixture:old", items);
		await emitAs(config, "fixture:old", ["fixture:old/task-done"]);
		expect(
			await pendingId("plugin_fixture_old", "fixture:old/task-done"),
		).toBeTruthy();
		await expect(
			emitAs(config, "fixture:old", ["fixture:old/"]),
		).rejects.toThrow();
	});

	it("rejects an invalid plugin id before touching the database", async () => {
		await expect(
			provisionPlugin(config, "bad" as PluginId, items),
		).rejects.toThrow(/Invalid plugin id/);
	});

	it("migrates once when two instances provision the same plugin at the same time", async () => {
		const race = migrations({
			"20261206120000_race": "CREATE TABLE race (id integer PRIMARY KEY);",
		});
		const [first, second] = await Promise.all([
			provisionPlugin(config, "fixture:race", race),
			provisionPlugin(config, "fixture:race", race),
		]);
		expect(first.applied + second.applied).toBe(1);
		expect(first.version).toBe(1);
		expect(second.version).toBe(1);
	});
});

describe("the plugin's login", () => {
	it("reads and writes its own tables and nothing else", async () => {
		await provisionPlugin(
			config,
			"fixture:other",
			migrations({
				"20261206120000_secrets":
					"CREATE TABLE secrets (id integer PRIMARY KEY, value text);",
			}),
		);
		const role = asPlugin(config, "fixture:items");
		try {
			await role.unsafe("INSERT INTO items (id, label) VALUES (1, 'shelf')");
			expect(await role.unsafe("SELECT label FROM items")).toEqual([
				{ label: "shelf" },
			]);
			await expect(role.unsafe('SELECT 1 FROM public."user"')).rejects.toThrow(
				/permission denied/,
			);
			await expect(
				role.unsafe("SELECT 1 FROM plugin_fixture_other.secrets"),
			).rejects.toThrow(/permission denied/);
			await expect(
				role.unsafe("CREATE TABLE evil (id integer)"),
			).rejects.toThrow(/permission denied/);
		} finally {
			await role.end();
		}
	});

	it("cannot read its migrations table or its outbox, and can only insert events", async () => {
		const role = asPlugin(config, "fixture:items");
		try {
			await expect(role.unsafe("SELECT 1 FROM _migrations")).rejects.toThrow(
				/permission denied/,
			);
			await expect(role.unsafe("SELECT 1 FROM _outbox")).rejects.toThrow(
				/permission denied/,
			);
			await expect(role.unsafe("DELETE FROM _outbox")).rejects.toThrow(
				/permission denied/,
			);
			await role.unsafe(
				"INSERT INTO _outbox (name, payload) VALUES ($1, '{}')",
				["fixture:probe"],
			);
		} finally {
			await role.end();
		}
	});

	it("cannot escalate with SET ROLE or SET SESSION AUTHORIZATION", async () => {
		const role = asPlugin(config, "fixture:items");
		try {
			await expect(
				role.unsafe(`SET ROLE "${database.env.DB_USER}"`),
			).rejects.toThrow(/permission denied/);
			await expect(
				role.unsafe(`SET SESSION AUTHORIZATION "${database.env.DB_USER}"`),
			).rejects.toThrow(/permission denied/);
			await role.unsafe("RESET ROLE");
			expect(await role.unsafe("SELECT current_user AS who")).toEqual([
				{ who: "plugin_fixture_items" },
			]);
		} finally {
			await role.end();
		}
	});

	it("the plugin pool connects as the role and uses its schema by default", async () => {
		const handle = pluginDb(config, "fixture:items");
		expect(pluginDb(config, "fixture:items")).toBe(handle);
		// raw-sql: reads the pool's login and search path, which the plugin relies on.
		const rows = await handle.execute<{ who: string; schema: string }>(
			sql`SELECT current_user AS who, current_schema() AS schema`,
		);
		expect(rows[0]).toEqual({
			who: "plugin_fixture_items",
			schema: "plugin_fixture_items",
		});
	});
});

describe("events", () => {
	it("records an event of a plugin's own hook point in its outbox, from the plugin's transaction, and relays it", async () => {
		await pluginDb(config, "fixture:items").transaction((tx) =>
			emitInPluginOutbox(tx, {
				name: "fixture:items.thing.created",
				payload: { n: 2 },
			}),
		);
		const id = await pendingId(
			"plugin_fixture_items",
			"fixture:items.thing.created",
		);
		expect(await relayPluginEvents(core.db, record)).toBeGreaterThanOrEqual(1);
		expect(await eventsNamed("fixture:items.thing.created")).toEqual([{ id }]);
	});

	it("relays a committed plugin event to the core outbox under its own id, once", async () => {
		await emitAs(config, "fixture:items", ["fixture:relay-once"], '{"n":1}');
		const id = await pendingId("plugin_fixture_items", "fixture:relay-once");
		expect(await relayPluginEvents(core.db, record)).toBeGreaterThanOrEqual(1);
		expect(await eventsNamed("fixture:relay-once")).toEqual([{ id }]);
		// A second relay has nothing left to move.
		expect(await relayPluginEvents(core.db, record)).toBe(0);
		expect(await eventsNamed("fixture:relay-once")).toEqual([{ id }]);
	});

	it("records an event that is already in the core outbox once, and drops the plugin's copy", async () => {
		await emitAs(config, "fixture:items", ["fixture:duplicate"]);
		const id = await pendingId("plugin_fixture_items", "fixture:duplicate");
		// The same event is in the core outbox already, as after a crash between copy and delete.
		await database.sql`INSERT INTO event_outbox (id, name, payload) VALUES (${id}, 'fixture:duplicate', '{}')`;
		await relayPluginEvents(core.db, record);
		expect(await eventsNamed("fixture:duplicate")).toEqual([{ id }]);
		const left = await database.sql.unsafe(
			`SELECT 1 FROM "plugin_fixture_items"."_outbox" WHERE id = $1`,
			[id],
		);
		expect(left).toHaveLength(0);
	});

	it("keeps every event of a batch when the relay crashes part-way", async () => {
		await emitAs(config, "fixture:items", [
			"fixture:crash-a",
			"fixture:crash-b",
		]);
		let calls = 0;
		const crashing: RecordEvent = async (tx, event) => {
			calls += 1;
			if (calls === 2) throw new Error("crash");
			return record(tx, event);
		};
		await expect(relayPluginEvents(core.db, crashing)).rejects.toThrow("crash");
		// The failed batch rolled back: nothing reached the core outbox.
		expect(await eventsNamed("fixture:crash-a")).toHaveLength(0);
		expect(await eventsNamed("fixture:crash-b")).toHaveLength(0);
		await pendingId("plugin_fixture_items", "fixture:crash-a");
		// The next run delivers both, once.
		await relayPluginEvents(core.db, record);
		expect(await eventsNamed("fixture:crash-a")).toHaveLength(1);
		expect(await eventsNamed("fixture:crash-b")).toHaveLength(1);
	});

	it("relays more events than one batch holds", async () => {
		const role = asPlugin(config, "fixture:items");
		try {
			await role.unsafe(
				"INSERT INTO _outbox (name, payload) SELECT 'fixture:bulk', '{}' FROM generate_series(1, 150)",
			);
		} finally {
			await role.end();
		}
		await relayPluginEvents(core.db, record);
		expect(await eventsNamed("fixture:bulk")).toHaveLength(150);
	});
});

describe("audit entries", () => {
	async function writeAudit(
		rows: { action: string; subject?: string; actor?: [string, string] }[],
	) {
		const role = asPlugin(config, "fixture:items");
		try {
			await role.begin(async (tx) => {
				for (const row of rows) {
					await tx.unsafe(
						"INSERT INTO _audit (action, subject, data, actor_kind, actor_id) VALUES ($1, $2, $3::text::jsonb, $4, $5)",
						[
							row.action,
							row.subject ?? null,
							'{"before":1,"password":"hunter2"}',
							row.actor?.[0] ?? null,
							row.actor?.[1] ?? null,
						],
					);
				}
			});
		} finally {
			await role.end();
		}
	}

	async function logged(action: string) {
		return database.sql`
			SELECT actor_kind, actor_id, target_kind, target_id, metadata
			FROM audit_log WHERE action = ${action} ORDER BY seq`;
	}

	it("names the plugin of a schema", () => {
		expect(pluginIdOfSchema("plugin_builtin_people")).toBe("builtin:people");
		expect(pluginIdOfSchema("plugin_my-org_my_thing")).toBe("my-org:my_thing");
	});

	it("moves them into the audit log in write order, once, with the named actor or the plugin", async () => {
		await writeAudit([
			{ action: "thing.first", subject: "S-1", actor: ["user", "u-1"] },
			{ action: "thing.first" },
		]);
		expect(await relayPluginAudit(core.db)).toBe(2);
		const rows = await logged("fixture:items.thing.first");
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({
			actor_kind: "user",
			actor_id: "u-1",
			target_kind: "fixture:items",
			target_id: "S-1",
		});
		expect(rows[1]).toMatchObject({
			actor_kind: "plugin",
			actor_id: "fixture:items",
			target_kind: null,
		});
		// The details are redacted like every audit entry's.
		expect(JSON.stringify(rows[0]!.metadata)).not.toContain("hunter2");
		expect(await relayPluginAudit(core.db)).toBe(0);
	});

	it("keeps a system or anonymous actor, and falls back to the plugin for a user without an id", async () => {
		await writeAudit([
			{ action: "thing.actors", actor: ["system", ""] },
			{ action: "thing.actors", actor: ["anonymous", ""] },
			{ action: "thing.actors", actor: ["user", ""] },
		]);
		await relayPluginAudit(core.db);
		const rows = await logged("fixture:items.thing.actors");
		expect(rows.map((row) => row.actor_kind)).toEqual([
			"system",
			"anonymous",
			"plugin",
		]);
	});

	it("relays more entries than one batch holds", async () => {
		await writeAudit(
			Array.from({ length: 205 }, () => ({ action: "thing.many" })),
		);
		expect(await relayPluginAudit(core.db)).toBe(205);
		expect(await logged("fixture:items.thing.many")).toHaveLength(205);
	});

	it("lets the plugin only insert, and rejects an action with a colon", async () => {
		const role = asPlugin(config, "fixture:items");
		try {
			await expect(role.unsafe("SELECT 1 FROM _audit")).rejects.toThrow(
				/permission denied/,
			);
			await expect(role.unsafe("DELETE FROM _audit")).rejects.toThrow(
				/permission denied/,
			);
			await expect(
				role.unsafe("INSERT INTO _audit (action) VALUES ('a:b')"),
			).rejects.toThrow(/_audit_action/);
		} finally {
			await role.end();
		}
	});
});

describe("purging", () => {
	it("moves pending events to the core outbox, removes the schema and the login, and audits it", async () => {
		await provisionPlugin(config, "fixture:gone", items);
		await emitAs(config, "fixture:gone", ["fixture:gone-a", "fixture:gone-b"]);
		const result = await purgePlugin(config, "fixture:gone", {
			kind: "system",
		});
		expect(result).toEqual({ relayed: 2 });
		expect(await eventsNamed("fixture:gone-a")).toHaveLength(1);
		expect(await eventsNamed("fixture:gone-b")).toHaveLength(1);
		const schemas = await database.sql`
			SELECT 1 FROM pg_namespace WHERE nspname = 'plugin_fixture_gone'`;
		expect(schemas).toHaveLength(0);
		const logins = await database.sql`
			SELECT 1 FROM pg_roles WHERE rolname = 'plugin_fixture_gone'`;
		expect(logins).toHaveLength(0);
		const [audit] = await database.sql`
			SELECT metadata FROM audit_log WHERE action = 'core:plugin.purged'
			ORDER BY seq DESC LIMIT 1`;
		expect(audit?.metadata).toEqual({
			schema: "plugin_fixture_gone",
			relayed: 2,
		});
	});

	it("appends the plugin's pending audit entries to the audit log, and purges a schema that has no audit table", async () => {
		await provisionPlugin(config, "fixture:gone-audit", items);
		const role = asPlugin(config, "fixture:gone-audit");
		try {
			await role.unsafe("INSERT INTO _audit (action) VALUES ('thing.left')");
		} finally {
			await role.end();
		}
		await purgePlugin(config, "fixture:gone-audit", { kind: "system" });
		const rows = await database.sql`
			SELECT 1 FROM audit_log WHERE action = 'fixture:gone-audit.thing.left'`;
		expect(rows).toHaveLength(1);
		await provisionPlugin(config, "fixture:old-schema", items);
		await database.sql.unsafe(
			'DROP TABLE "plugin_fixture_old-schema"."_audit"',
		);
		await purgePlugin(config, "fixture:old-schema", { kind: "system" });
	});

	it("does nothing when there is no data left to remove", async () => {
		await provisionPlugin(config, "fixture:twice", items);
		expect(await pluginSchemas(core.db)).toContain("plugin_fixture_twice");
		await purgePlugin(config, "fixture:twice", { kind: "system" });
		expect(await pluginSchemas(core.db)).not.toContain("plugin_fixture_twice");
		const before = await database.sql`SELECT count(*)::int AS n FROM audit_log`;
		expect(
			await purgePlugin(config, "fixture:twice", { kind: "system" }),
		).toEqual({ relayed: 0 });
		const after = await database.sql`SELECT count(*)::int AS n FROM audit_log`;
		expect(after[0]!.n).toBe(before[0]!.n);
	});

	it("removes the login even while one of its sessions is open", async () => {
		await provisionPlugin(config, "fixture:held", items);
		const open = asPlugin(config, "fixture:held");
		try {
			await open.unsafe("SELECT 1");
			expect(
				await purgePlugin(config, "fixture:held", { kind: "system" }),
			).toEqual({
				relayed: 0,
			});
			const logins = await database.sql`
				SELECT 1 FROM pg_roles WHERE rolname = 'plugin_fixture_held'`;
			expect(logins).toHaveLength(0);
		} finally {
			await open.end().catch(() => {});
		}
	});

	it("writes the audit entry in the transaction it is given", async () => {
		const before = await database.sql`SELECT count(*)::int AS n FROM audit_log`;
		await core.db.transaction(async (tx) => {
			await auditPluginPurged(
				tx,
				{ plugin: "fixture:audit", schema: "plugin_fixture_audit", relayed: 0 },
				{ kind: "system" },
			);
		});
		const after = await database.sql`SELECT count(*)::int AS n FROM audit_log`;
		expect(after[0]!.n).toBe(before[0]!.n + 1);
	});
});

describe("closing the pools", () => {
	it("closes the plugin's pool and creates a new one on the next use", async () => {
		const first = pluginDb(config, "fixture:items");
		await closePluginPools();
		expect(pluginDb(config, "fixture:items")).not.toBe(first);
	});
});
