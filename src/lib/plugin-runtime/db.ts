/*
 * Database isolation for plugins (docs/adr/0036-plugin-database-isolation.md).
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
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
	AUDIT_TABLE,
	MIGRATIONS_TABLE,
	OUTBOX_TABLE,
	PluginDatabaseError,
	pluginLockKey,
	pluginPassword,
	pluginSchemaName,
	provisionPluginSchema,
	type ProvisionResult,
	SCHEMA_PREFIX,
} from "@tingbok/plugin-sdk/runtime/database";
import type { PluginId } from "@tingbok/plugin-sdk";
import postgres, { type Sql } from "postgres";
import { getTimezone } from "#lib/time/timezone.ts";
import { auditPluginPurged } from "../server/audit/core.ts";
import { type AuditActor, appendAudit } from "../server/audit/log.ts";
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

/** The most events one relay transaction moves. */
const RELAY_BATCH = 100;
/** The relay runs every minute, like the outbox's own safety-net dispatch. */
export const PLUGIN_RELAY_CRON = "* * * * *";
export const PLUGIN_RELAY_JOB = "core:plugin-db/relay";

type Db = PostgresJsDatabase<Record<string, never>>;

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

export {
	MIGRATIONS_TABLE,
	OUTBOX_TABLE,
	PluginDatabaseError,
	pluginLockKey,
	pluginPassword,
	pluginSchemaName,
};
export type { ProvisionResult };

/**
 * Creates the plugin's schema, its login role and its `_outbox` when they are missing, and runs the
 * plugin's pending migrations (see `provisionPluginSchema`). Used on enable and on upgrade, before the
 * plugin's setup. It runs as the migrating login on a connection of its own, so two instances take turns.
 */
export async function provisionPlugin(
	config: Config,
	id: PluginId,
	folder: string | undefined,
): Promise<ProvisionResult> {
	const migrator = dbConnectionOptions(config.db, "migrate");
	// One connection holds the session lock for the whole run.
	const client = postgres({
		...migrator,
		max: 1,
		onnotice: () => {},
		connection: { TimeZone: "UTC" },
	});
	try {
		return await provisionPluginSchema(drizzle({ client }), {
			id,
			password: pluginPassword(config.settingsEncryptionKey.reveal(), id),
			folder,
			migratorUser: migrator.username,
			appUser: config.db.user,
		});
	} finally {
		await client.end();
	}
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

/** The plugin id of a schema name: `plugin_builtin_people` is `builtin:people` (a namespace has no underscore). */
export function pluginIdOfSchema(schema: string): string {
	const rest = schema.slice(SCHEMA_PREFIX.length);
	const split = rest.indexOf("_");
	return `${rest.slice(0, split)}:${rest.slice(split + 1)}`;
}

/** The actor of an entry: the one the plugin named, else the plugin (a user or token needs an id). */
function auditActorOf(
	kind: "user" | "token" | "system" | "anonymous" | null,
	id: string | null,
	plugin: string,
): AuditActor {
	if (kind === "system" || kind === "anonymous") return { kind };
	if ((kind === "user" || kind === "token") && id) return { kind, id };
	return { kind: "plugin", id: plugin };
}

/** Moves up to `limit` of a plugin's audit entries into the audit log, in `tx`; returns how many it moved. */
async function moveAuditBatch(
	tx: Transaction,
	schemaname: string,
	limit: number,
): Promise<number> {
	const plugin = pluginIdOfSchema(schemaname);
	// raw-sql: the plugin's table is named at run time; DELETE ... RETURNING claims the rows.
	const rows = await tx.execute<{
		id: string;
		action: string;
		subject: string | null;
		data: Record<string, unknown>;
		actor_kind: "user" | "token" | "system" | "anonymous" | null;
		actor_id: string | null;
		created_at: string;
	}>(
		sql`DELETE FROM ${ident(schemaname)}.${ident(AUDIT_TABLE)} WHERE id IN (SELECT id FROM ${ident(schemaname)}.${ident(AUDIT_TABLE)} ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED) RETURNING id, action, subject, data, actor_kind, actor_id, created_at`,
	);
	// The ids are uuidv7: their text order is their write order.
	rows.sort((a, b) => a.id.localeCompare(b.id));
	for (const row of rows) {
		await appendAudit(tx, {
			action: `${plugin}.${row.action}`,
			actor: auditActorOf(row.actor_kind, row.actor_id, plugin),
			...(row.subject ? { target: { kind: plugin, id: row.subject } } : {}),
			metadata: row.data,
		});
	}
	return rows.length;
}

/**
 * Moves every plugin's audit entries into the core audit log, in batches of one transaction each: the
 * rows are deleted from the plugin's `_audit` and appended, in id order (which is write order), so a
 * crash leaves both or neither. The log shows `<plugin id>.<action>`, with the actor the plugin named
 * (else the plugin) and the plugin's `data` as details. Returns the number of entries appended.
 */
export async function relayPluginAudit(
	database: Database = appDb(),
): Promise<number> {
	// raw-sql: pg_tables lists the plugins' audit tables, whose schemas are only known at run time.
	const tables = await database.execute<{ schemaname: string }>(
		sql`SELECT schemaname FROM pg_tables WHERE tablename = ${AUDIT_TABLE} AND left(schemaname, ${SCHEMA_PREFIX.length}) = ${SCHEMA_PREFIX}`,
	);
	let relayed = 0;
	for (const { schemaname } of tables) {
		for (;;) {
			const claimed = await database.transaction(async (tx) => {
				return moveAuditBatch(tx, schemaname, RELAY_BATCH);
			});
			relayed += claimed;
			if (claimed < RELAY_BATCH) break;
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
				// Independent drains: one failing does not hold the other back.
				await Promise.all([relayPluginEvents(), relayPluginAudit()]);
			},
			schedule: { cron: PLUGIN_RELAY_CRON, tz },
		},
	];
}

/** The names of the plugin schemas that exist: the plugins that have data in the database. */
export async function pluginSchemas(
	database: Database | Transaction = appDb(),
): Promise<Set<string>> {
	// raw-sql: pg_namespace is a system catalogue, which the schema does not describe.
	const found = await database.execute<{ nspname: string }>(
		sql`SELECT nspname FROM pg_namespace WHERE left(nspname, ${SCHEMA_PREFIX.length}) = ${SCHEMA_PREFIX}`,
	);
	return new Set(found.map(({ nspname }) => nspname));
}

export type PurgeResult = {
	/** Events moved from the plugin's outbox to the core outbox. */
	relayed: number;
};

/**
 * Removes a plugin's database: its pending events go to the core outbox, then its schema and its
 * login role are dropped, in one transaction with the audit entry. The caller disables the plugin
 * first, on every instance. A failure rolls everything back, so the purge can simply be run again.
 * Without a schema there is nothing left to remove, and nothing happens.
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
			if (!(await pluginSchemas(tx)).has(schema)) return 0;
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
			// Its pending audit entries go to the audit log in the same transaction.
			// raw-sql: the table's name is built at run time; a schema from before `_audit` has none.
			const [hasAudit] = await tx.execute<{ known: boolean }>(
				sql`SELECT to_regclass(${`${schema}.${AUDIT_TABLE}`}) IS NOT NULL AS known`,
			);
			if (hasAudit!.known) {
				await moveAuditBatch(tx, schema, Number.MAX_SAFE_INTEGER);
			}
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
