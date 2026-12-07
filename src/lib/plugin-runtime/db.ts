/*
 * Database isolation for plugins (docs/adr/0036-plugin-database-isolation.md, SPEC §8.6).
 *
 * A plugin owns the schema `plugin_<ns>_<name>` and a login role of the same name. The role reads
 * and writes its own tables, may only insert into the host-managed `_outbox`, and has no grant on
 * `public` or on another plugin's schema. The migrating login creates both and runs the plugin's
 * migrations, under an advisory lock keyed by the plugin, so instances take turns and the first one
 * migrates. The role's password is derived from the settings key and the plugin id, so every
 * instance connects without shared state.
 *
 * Events: a plugin inserts into its `_outbox` in its own transaction; a relay job moves the rows
 * into the core outbox (`event_outbox`) under their own ids, in one transaction with the delete, so
 * a crash between the two repeats nothing and loses nothing.
 */
import { createHash, hkdfSync } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { PLUGIN_ID_PATTERN, type PluginId } from "@tingbok/plugin-sdk";
import postgres, { type Sql } from "postgres";
import { getTimezone } from "#lib/time/timezone.ts";
import { auditPluginPurged } from "../server/audit/core.ts";
import type { AuditActor } from "../server/audit/log.ts";
import { type Config, dbConnectionOptions } from "../server/config.ts";
import {
	connect,
	type Database,
	type Transaction,
} from "../server/db/client.ts";
import { db as appDb } from "../server/db/index.ts";
import type { JobDefinition } from "../server/jobs/types.ts";
import { relay as relayEvent } from "../server/outbox/index.ts";
import { pluginSetting } from "../server/db/schema/index.ts";

/** The name prefix of a plugin's schema and login role. */
const SCHEMA_PREFIX = "plugin_";
/** PostgreSQL keeps 63 bytes of an identifier; the schema and the role share one name. */
const MAX_NAME_LENGTH = 63;
/** The host-managed table of events a plugin emitted, in its schema. */
export const OUTBOX_TABLE = "_outbox";
/** The per-plugin migrations table, in the plugin's schema. */
export const MIGRATIONS_TABLE = "_migrations";
/** A plugin's event names: the core outbox's name format, checked by the table itself. */
const OUTBOX_NAME_CHECK =
	"^[a-z][a-z0-9-]*:[a-z][a-z0-9.-]*(/[a-z][a-z0-9.-]*)?$";
/** The most events one relay transaction moves. */
const RELAY_BATCH = 100;
/** The relay runs every minute, like the outbox's own safety-net dispatch. */
export const PLUGIN_RELAY_CRON = "* * * * *";
export const PLUGIN_RELAY_JOB = "core:plugin-db/relay";

type Db = PostgresJsDatabase<Record<string, never>>;

/** A plugin's database could not be set up or migrated, or purged. The plugin stays disabled. */
export class PluginDatabaseError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "PluginDatabaseError";
	}
}

/** The schema and the login role of a plugin, e.g. `plugin_builtin_calendar`. */
export function pluginSchemaName(id: PluginId): string {
	if (!PLUGIN_ID_PATTERN.test(id)) {
		throw new PluginDatabaseError(`Invalid plugin id "${id}"`);
	}
	const [namespace, name] = id.split(":") as [string, string];
	const schema = `${SCHEMA_PREFIX}${namespace}_${name}`;
	if (Buffer.byteLength(schema) > MAX_NAME_LENGTH) {
		throw new PluginDatabaseError(
			`The plugin id "${id}" is too long for a schema and login name (${MAX_NAME_LENGTH} bytes at most)`,
		);
	}
	return schema;
}

/**
 * The plugin role's password: HKDF-SHA256 of the settings key with the plugin id as context. It is
 * URL-safe base64, so it needs no escaping in the `ALTER ROLE` statement.
 */
export function pluginPassword(settingsKey: Uint8Array, id: PluginId): string {
	const bytes = hkdfSync(
		"sha256",
		settingsKey,
		new Uint8Array(0),
		`tingbok/plugin-db/${id}`,
		32,
	);
	return Buffer.from(bytes).toString("base64url");
}

/** The advisory lock of a plugin's provisioning and purge: a 64-bit key from its id. */
export function pluginLockKey(id: PluginId): string {
	const digest = createHash("sha256").update(`tingbok-plugin:${id}`).digest();
	return digest.readBigInt64BE(0).toString();
}

/** The advisory lock of the first boot (the enabling of the built-in plugins), a 64-bit key. */
const FIRST_BOOT_LOCK = createHash("sha256")
	.update("tingbok:first-boot")
	.digest()
	.readBigInt64BE(0)
	.toString();

/**
 * Runs `run` while holding the first-boot lock, so the instances starting on one database take turns:
 * the second finds the enablement already stored. The lock is a session lock on a connection of its own,
 * held while `run` works (which uses the pool), and released when that connection closes.
 */
export async function withFirstBootLock<T>(
	config: Config,
	run: () => Promise<T>,
): Promise<T> {
	const { db, close } = connect(dbConnectionOptions(config.db), 1);
	try {
		// raw-sql: a session-level advisory lock on a connection of its own; it is released when the connection closes.
		await db.execute(sql`SELECT pg_advisory_lock(${FIRST_BOOT_LOCK}::bigint)`);
		return await run();
	} finally {
		await close();
	}
}

function ident(name: string) {
	return sql.identifier(name);
}

function connectAs(
	config: Config,
	login: { username: string; password: string },
	options: { max: number; idleTimeout: number; searchPath: string },
): Sql {
	const { host, port, database, ssl } = dbConnectionOptions(config.db);
	return postgres({
		host,
		port,
		database,
		ssl,
		username: login.username,
		password: login.password,
		max: options.max,
		idle_timeout: options.idleTimeout,
		connection: {
			TimeZone: "UTC",
			search_path: options.searchPath,
		},
	});
}

export type ProvisionResult = {
	/** Migrations applied by this run. */
	applied: number;
	/** The plugin's schema version afterwards: the number of its applied migrations. */
	version: number;
};

/**
 * Creates the plugin's schema, its login role and its `_outbox` when they are missing, and runs the
 * plugin's pending migrations. Used on enable and on upgrade, before the plugin's setup. It runs as
 * the migrating login, under an advisory lock keyed by the plugin, so two instances take turns and
 * the second finds everything applied. A failing migration rolls back and throws a
 * `PluginDatabaseError`; the caller keeps the plugin disabled.
 */
export async function provisionPlugin(
	config: Config,
	id: PluginId,
	folder: string | undefined,
): Promise<ProvisionResult> {
	const schema = pluginSchemaName(id);
	const password = pluginPassword(config.settingsEncryptionKey.reveal(), id);
	const migrator = dbConnectionOptions(config.db, "migrate");
	// One connection holds the session lock for the whole run.
	const client = postgres({
		...migrator,
		max: 1,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
	});
	const db = drizzle({ client });
	try {
		// raw-sql: a session-level advisory lock on the plugin; released when the connection closes.
		await db.execute(
			sql`SELECT pg_advisory_lock(${pluginLockKey(id)}::bigint)`,
		);
		// raw-sql: the schema and the login are DDL with names validated above.
		await db.execute(sql`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
		await ensureRole(db, schema, password);
		// raw-sql: the host's table, created with the schema; its name check mirrors the core outbox.
		await db.execute(sql`
			CREATE TABLE IF NOT EXISTS ${ident(schema)}.${ident(OUTBOX_TABLE)} (
				id uuid PRIMARY KEY DEFAULT uuidv7(),
				name text NOT NULL,
				payload jsonb NOT NULL,
				created_at timestamp with time zone NOT NULL DEFAULT now(),
				CONSTRAINT ${ident(`${OUTBOX_TABLE}_name`)} CHECK (name ~ '${sql.raw(OUTBOX_NAME_CHECK)}')
			)
		`);
		// raw-sql: an outbox created before the name check allowed `/<event>` gets the current check; idempotent.
		await db.execute(sql`
			ALTER TABLE ${ident(schema)}.${ident(OUTBOX_TABLE)}
				DROP CONSTRAINT IF EXISTS ${ident(`${OUTBOX_TABLE}_name`)},
				ADD CONSTRAINT ${ident(`${OUTBOX_TABLE}_name`)} CHECK (name ~ '${sql.raw(OUTBOX_NAME_CHECK)}')
		`);
		const before = await appliedMigrations(db, schema);
		try {
			if (folder !== undefined) {
				// raw-sql: the plugin's migrations write unqualified names, so they run in its schema.
				await db.execute(sql`SET search_path TO ${ident(schema)}`);
				await migrate(db, {
					migrationsFolder: folder,
					migrationsSchema: schema,
					migrationsTable: MIGRATIONS_TABLE,
				});
			} else {
				// raw-sql: a plugin without migrations still gets the migrations table Drizzle would create, so its grants and later runs find it.
				await db.execute(
					sql`CREATE TABLE IF NOT EXISTS ${ident(schema)}.${ident(MIGRATIONS_TABLE)} (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
				);
			}
		} catch (error) {
			throw new PluginDatabaseError(
				`The migrations of plugin ${id} failed; the plugin stays disabled`,
				{ cause: error },
			);
		}
		await grantPrivileges(db, config, schema);
		const version = await appliedMigrations(db, schema);
		return { applied: version - before, version };
	} finally {
		await client.end();
	}
}

async function ensureRole(db: Db, role: string, password: string) {
	// raw-sql: the role is checked in the catalogue and then created with DDL; the provisioning lock
	// serialises it, the name is validated by pluginSchemaName, and the password is URL-safe base64
	// (pluginPassword), so it needs no bind parameter in DDL.
	const existing = await db.execute(
		sql`SELECT 1 FROM pg_roles WHERE rolname = ${role}`,
	);
	// raw-sql: CREATE ROLE is DDL, see above.
	const created =
		existing.length === 0
			? [
					sql`CREATE ROLE ${ident(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`,
				]
			: [];
	for (const statement of created) {
		// raw-sql: runs the DDL statements built above.
		await db.execute(statement);
	}
	// raw-sql: ALTER ROLE is DDL, see above.
	await db.execute(
		sql.raw(`ALTER ROLE "${role}" LOGIN PASSWORD '${password}'`),
	);
}

/**
 * The plugin's privileges, re-applied after every run: its role gets its own tables (not its
 * migrations table), inserts into `_outbox` and nothing else. The app login, when it is a different
 * login, may use the schema and read and delete `_outbox` rows (the relay claims rows with FOR UPDATE), nothing else.
 */
async function grantPrivileges(db: Db, config: Config, schema: string) {
	const app = config.db.user;
	const migrator = dbConnectionOptions(config.db, "migrate").username;
	// raw-sql: GRANT and REVOKE are DDL; the names come from validated identifiers only.
	const statements = [
		sql`GRANT USAGE ON SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		sql`REVOKE ALL ON ALL TABLES IN SCHEMA ${ident(schema)} FROM ${ident(schema)}`,
		sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		sql`REVOKE ALL ON ${ident(schema)}.${ident(MIGRATIONS_TABLE)} FROM ${ident(schema)}`,
		sql`REVOKE ALL ON ${ident(schema)}.${ident(OUTBOX_TABLE)} FROM ${ident(schema)}`,
		sql`GRANT INSERT ON ${ident(schema)}.${ident(OUTBOX_TABLE)} TO ${ident(schema)}`,
		sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		// The app login's part; nothing when it is the migrating login, which owns the schema.
		...(app === migrator
			? []
			: [
					sql`REVOKE ALL ON ALL TABLES IN SCHEMA ${ident(schema)} FROM ${ident(app)}`,
					sql`GRANT USAGE ON SCHEMA ${ident(schema)} TO ${ident(app)}`,
					sql`GRANT SELECT, UPDATE, DELETE ON ${ident(schema)}.${ident(OUTBOX_TABLE)} TO ${ident(app)}`,
				]),
	];
	for (const statement of statements) {
		// raw-sql: runs the grants built above.
		await db.execute(statement);
	}
}

async function appliedMigrations(db: Db, schema: string): Promise<number> {
	// raw-sql: the table's name is built at run time, and it does not exist before the first run.
	const [known] = await db.execute<{ known: boolean }>(
		sql`SELECT to_regclass(${`${schema}.${MIGRATIONS_TABLE}`}) IS NOT NULL AS known`,
	);
	if (!known!.known) return 0;
	// raw-sql: the table exists (checked above); its name is validated by pluginSchemaName.
	const [row] = await db.execute<{ n: number }>(
		sql`SELECT count(*)::int AS n FROM ${ident(schema)}.${ident(MIGRATIONS_TABLE)}`,
	);
	return row!.n;
}

// The pool of each plugin on this instance: connections only, never shared business state.
const pools = new Map<PluginId, { db: Db; client: Sql }>();

/**
 * The plugin's own database handle: a small, lazily opened pool that connects as the plugin's role
 * and uses its schema by default. Nothing else is reachable through it.
 */
export function pluginDb(config: Config, id: PluginId): Db {
	const known = pools.get(id);
	if (known) return known.db;
	const schema = pluginSchemaName(id);
	const client = connectAs(
		config,
		{
			username: schema,
			password: pluginPassword(config.settingsEncryptionKey.reveal(), id),
		},
		{
			max: config.pluginDb.poolMax,
			idleTimeout: config.pluginDb.idleTimeoutSeconds,
			searchPath: schema,
		},
	);
	const entry = { db: drizzle({ client }), client };
	pools.set(id, entry);
	return entry.db;
}

/** Closes the plugin's pool on this instance (disabling or purging it). */
export async function closePluginPool(id: PluginId): Promise<void> {
	const entry = pools.get(id);
	pools.delete(id);
	await entry?.client.end();
}

/** Closes every plugin pool (shutdown). */
export async function closePluginPools(): Promise<void> {
	await Promise.all([...pools.keys()].map((id) => closePluginPool(id)));
}

/** Hands one event from a plugin's outbox to the core outbox; true when it was new. */
export type RecordEvent = (
	tx: Transaction,
	event: { id: string; name: string; payload: unknown },
) => Promise<boolean>;

/**
 * Moves every plugin's pending events into the core outbox. Each batch is one transaction: the
 * rows are deleted from the plugin's `_outbox` and recorded in the core outbox under their own ids,
 * so a crash leaves both or neither. Rows claimed by another instance are skipped.
 * Returns the number of events that were new to the core outbox.
 */
export async function relayPluginEvents(
	database: Database = appDb(),
	record: RecordEvent = relayEvent,
): Promise<number> {
	// raw-sql: pg_tables lists the plugins' outboxes, whose schemas are only known at run time.
	const outboxes = await database.execute<{ schemaname: string }>(
		sql`SELECT schemaname FROM pg_tables WHERE tablename = ${OUTBOX_TABLE} AND left(schemaname, ${SCHEMA_PREFIX.length}) = ${SCHEMA_PREFIX}`,
	);
	let relayed = 0;
	for (const { schemaname } of outboxes) {
		for (;;) {
			const moved = await database.transaction(async (tx) => {
				// raw-sql: the plugin's table is named at run time; DELETE ... RETURNING claims the rows.
				const rows = await tx.execute<{
					id: string;
					name: string;
					payload: unknown;
				}>(
					sql`DELETE FROM ${ident(schemaname)}.${ident(OUTBOX_TABLE)} WHERE id IN (SELECT id FROM ${ident(schemaname)}.${ident(OUTBOX_TABLE)} ORDER BY id LIMIT ${RELAY_BATCH} FOR UPDATE SKIP LOCKED) RETURNING id, name, payload`,
				);
				let fresh = 0;
				for (const row of rows) {
					if (await record(tx, row)) fresh += 1;
				}
				return { claimed: rows.length, fresh };
			});
			relayed += moved.fresh;
			if (moved.claimed < RELAY_BATCH) break;
		}
	}
	return relayed;
}

/**
 * The relay job: every minute, on one instance (a cron schedule of the queue), it relays the
 * plugins' events to the core outbox, whose dispatcher then delivers them.
 */
export async function pluginDbJobs(): Promise<JobDefinition[]> {
	const tz = await getTimezone();
	return [
		{
			name: PLUGIN_RELAY_JOB,
			keyed: true,
			retry: { limit: 5, delaySeconds: 5, backoff: true, maxDelaySeconds: 300 },
			handler: async () => {
				await relayPluginEvents();
			},
			schedule: { cron: PLUGIN_RELAY_CRON, tz },
		},
	];
}

export type PurgeResult = {
	/** Events moved from the plugin's outbox to the core outbox. */
	relayed: number;
};

/**
 * Removes a plugin's database: its pending events go to the core outbox, then its schema and its
 * login role are dropped, in one transaction with the audit entry. The caller disables the plugin
 * first, on every instance. A failure rolls everything back, so the purge can simply be run again.
 */
export async function purgePlugin(
	config: Config,
	id: PluginId,
	actor: AuditActor,
): Promise<PurgeResult> {
	const schema = pluginSchemaName(id);
	// The core handle, so the audit entry is written in the same transaction as the purge.
	const { db, close } = connect(dbConnectionOptions(config.db, "migrate"), 1);
	try {
		// raw-sql: the same session lock as provisioning, so a purge never overlaps a migration.
		await db.execute(
			sql`SELECT pg_advisory_lock(${pluginLockKey(id)}::bigint)`,
		);
		const relayed = await db.transaction(async (tx) => {
			// raw-sql: an exclusive lock waits for every plugin write in flight and blocks new ones,
			// so the copy below sees all committed events, and none can slip past it.
			await tx.execute(
				sql`LOCK TABLE ${ident(schema)}.${ident(OUTBOX_TABLE)} IN ACCESS EXCLUSIVE MODE`,
			);
			// raw-sql: copies the pending events into the core outbox under their own ids. They are
			// dispatched by the outbox's schedule, which picks up every event without a dispatch.
			const copied = await tx.execute<{ id: string }>(
				sql`INSERT INTO event_outbox (id, name, payload) SELECT id, name, payload FROM ${ident(schema)}.${ident(OUTBOX_TABLE)} ON CONFLICT (id) DO NOTHING RETURNING id`,
			);
			// raw-sql: DDL; the schema holds the plugin's tables, its migrations and its outbox.
			await tx.execute(sql`DROP SCHEMA ${ident(schema)} CASCADE`);
			// raw-sql: DDL; the login has no privileges left once its schema is gone.
			await tx.execute(sql`DROP ROLE ${ident(schema)}`);
			// The settings the admin stored for the plugin go with its data.
			await tx.delete(pluginSetting).where(eq(pluginSetting.pluginId, id));
			await auditPluginPurged(
				tx,
				{ plugin: id, schema, relayed: copied.length },
				actor,
			);
			return copied.length;
		});
		await closePluginPool(id);
		return { relayed };
	} finally {
		await close();
	}
}
