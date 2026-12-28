/*
 * A plugin's database isolation (ADR 0006): its schema, its login role and the host's `_outbox` table,
 * and its migrations. The app and the testkit provision a plugin with the same code, so a plugin
 * that passes the testkit's isolation checks gets the same schema and grants in the app. The functions
 * take a connection and the names; the app's configuration and its pools stay in the host.
 *
 * Node only (the password is derived with HKDF): import it through `@tingbok/plugin-sdk/runtime/database`.
 */
import { createHash, hkdfSync } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { PLUGIN_ID_PATTERN, type PluginId } from "../plugin/id.ts";

/** The name prefix of a plugin's schema and login role. */
export const SCHEMA_PREFIX = "plugin_";
/** PostgreSQL keeps 63 bytes of an identifier; the schema and the role share one name. */
const MAX_NAME_LENGTH = 63;
/** The host-managed table of events a plugin emitted, in its schema. */
export const OUTBOX_TABLE = "_outbox";
/** The host-managed table of audit entries a plugin wrote, in its schema; a core job moves them into the audit log. */
export const AUDIT_TABLE = "_audit";
/** The per-plugin migrations table, in the plugin's schema. */
export const MIGRATIONS_TABLE = "_migrations";
/** A plugin's event names: the core outbox's name format, checked by the table itself. */
export const OUTBOX_NAME_CHECK =
	"^[a-z][a-z0-9-]*:[a-z][a-z0-9.-]*(/[a-z][a-z0-9.-]*)?$";

/**
 * Records an event of a plugin, of its own hook point (`<ns>:<name>.<point>`) or one it defines
 * (`<ns>:<name>/<event>`), in the plugin's `_outbox`, in the plugin's transaction: its role may insert there and
 * nowhere in core. The table gives the event an id that sorts by time, and the relay keeps it.
 */
export async function emitInPluginOutbox(
	tx: { execute: (query: ReturnType<typeof sql>) => PromiseLike<unknown> },
	event: { name: string; payload: unknown },
): Promise<void> {
	const owner = event.name.slice(0, event.name.search(/[./]/)) as PluginId;
	// raw-sql: writes the plugin's own _outbox, a host-managed table that Drizzle does not know; the name check is the table's.
	await tx.execute(
		sql`INSERT INTO ${ident(pluginSchemaName(owner))}.${ident(OUTBOX_TABLE)} (name, payload) VALUES (${event.name}, ${JSON.stringify(event.payload)}::text::jsonb)`,
	);
}

/** A plugin's database could not be set up or migrated, or purged. The plugin stays disabled. */
export class PluginDatabaseError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "PluginDatabaseError";
	}
}

/** The database handle the provisioning runs on: a drizzle client over postgres.js. */
export type PluginDb = PostgresJsDatabase<Record<string, never>>;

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

function ident(name: string) {
	return sql.identifier(name);
}

export type ProvisionResult = {
	/** Migrations applied by this run. */
	applied: number;
	/** The plugin's schema version afterwards: the number of its applied migrations. */
	version: number;
};

export type ProvisionOptions = {
	id: PluginId;
	/** The plugin role's password (see `pluginPassword`). */
	password: string;
	/** The plugin's Drizzle migrations folder, when it has one. */
	folder: string | undefined;
	/** The login that runs the provisioning; it owns the schema. */
	migratorUser: string;
	/** The application's login. Its grants apply only when it differs from the migrator. */
	appUser: string;
};

/**
 * Creates the plugin's schema, its login role and its `_outbox` when they are missing, and runs the
 * plugin's pending migrations. The caller passes a dedicated connection as the migrating login: this
 * takes the plugin's advisory lock on it, so two runs take turns and the second finds everything applied.
 * A failing migration rolls back and throws a `PluginDatabaseError`; the caller keeps the plugin disabled.
 */
export async function provisionPluginSchema(
	db: PluginDb,
	options: ProvisionOptions,
): Promise<ProvisionResult> {
	const { id, password, folder, migratorUser, appUser } = options;
	const schema = pluginSchemaName(id);
	// raw-sql: a session-level advisory lock on the plugin; released when the connection closes.
	await db.execute(sql`SELECT pg_advisory_lock(${pluginLockKey(id)}::bigint)`);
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
	// raw-sql: the host's audit table, created with the schema like `_outbox`; the relay drains it.
	await db.execute(sql`
		CREATE TABLE IF NOT EXISTS ${ident(schema)}.${ident(AUDIT_TABLE)} (
			id uuid PRIMARY KEY DEFAULT uuidv7(),
			action text NOT NULL,
			subject text,
			data jsonb NOT NULL DEFAULT '{}'::jsonb,
			actor_kind text,
			actor_id text,
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			CONSTRAINT ${ident(`${AUDIT_TABLE}_action`)} CHECK (action ~ '^[^:\\s]+$'),
			CONSTRAINT ${ident(`${AUDIT_TABLE}_actor_kind`)} CHECK (actor_kind IS NULL OR actor_kind IN ('user', 'token', 'system', 'anonymous'))
		)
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
	await grantPrivileges(db, { schema, migratorUser, appUser });
	const version = await appliedMigrations(db, schema);
	return { applied: version - before, version };
}

/**
 * PostgreSQL's SQLSTATEs of a role that another database of the same cluster changed at the same
 * moment: a unique violation or a duplicate object when it is created, and an internal error when
 * two updates of its catalogue row cross ("tuple concurrently updated").
 */
const ROLE_RACE = new Set(["23505", "42710", "XX000"]);
/**
 * The attempts of one role step. A race is over after the other database's statement commits, and a short random wait
 * keeps many databases that start at once from meeting again.
 */
const ROLE_ATTEMPTS = 12;

/**
 * The SQLSTATE of a database error. Drizzle wraps the driver's error in its own, which keeps the
 * driver's error as `cause`, so the chain is searched.
 */
export function sqlstateOf(error: unknown): string | undefined {
	let current: unknown = error;
	while (typeof current === "object" && current !== null) {
		const code = (current as { code?: unknown }).code;
		if (typeof code === "string") return code;
		current = (current as { cause?: unknown }).cause;
	}
	return undefined;
}

/**
 * Creates the plugin's login role if it is missing and sets its password. Roles belong to the whole
 * cluster, but the provisioning lock serialises one database only: two databases of one server (the
 * testkit's scratch databases, run in parallel) may change the same role at once, and PostgreSQL
 * then fails one statement with a `ROLE_RACE` state. The step runs again, and it reads the role
 * again, so the role is created once. The app has one database and never retries; any other error
 * is real and is thrown at once.
 */
async function ensureRole(db: PluginDb, role: string, password: string) {
	for (let attempt = 1; ; attempt += 1) {
		try {
			await setRole(db, role, password);
			return;
		} catch (error) {
			const raced = ROLE_RACE.has(sqlstateOf(error) ?? "");
			if (!raced || attempt >= ROLE_ATTEMPTS) throw error;
			await sleep(Math.random() * 10 * attempt);
		}
	}
}

async function setRole(db: PluginDb, role: string, password: string) {
	// raw-sql: the role is checked in the catalogue and then created with DDL; the provisioning lock
	// serialises it, the name is validated by pluginSchemaName, and the password is URL-safe base64
	// (pluginPassword), so it needs no bind parameter in DDL.
	const existing = await db.execute(
		sql`SELECT 1 FROM pg_roles WHERE rolname = ${role}`,
	);
	if (existing.length === 0) {
		// raw-sql: CREATE ROLE is DDL, see above.
		await db.execute(
			sql`CREATE ROLE ${ident(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`,
		);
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
async function grantPrivileges(
	db: PluginDb,
	{
		schema,
		migratorUser,
		appUser,
	}: { schema: string; migratorUser: string; appUser: string },
) {
	// raw-sql: GRANT and REVOKE are DDL; the names come from validated identifiers only.
	const statements = [
		sql`GRANT USAGE ON SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		sql`REVOKE ALL ON ALL TABLES IN SCHEMA ${ident(schema)} FROM ${ident(schema)}`,
		sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		sql`REVOKE ALL ON ${ident(schema)}.${ident(MIGRATIONS_TABLE)} FROM ${ident(schema)}`,
		sql`REVOKE ALL ON ${ident(schema)}.${ident(OUTBOX_TABLE)} FROM ${ident(schema)}`,
		sql`GRANT INSERT ON ${ident(schema)}.${ident(OUTBOX_TABLE)} TO ${ident(schema)}`,
		sql`REVOKE ALL ON ${ident(schema)}.${ident(AUDIT_TABLE)} FROM ${ident(schema)}`,
		sql`GRANT INSERT ON ${ident(schema)}.${ident(AUDIT_TABLE)} TO ${ident(schema)}`,
		sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${ident(schema)} TO ${ident(schema)}`,
		// The app login's part; nothing when it is the migrating login, which owns the schema.
		...(appUser === migratorUser
			? []
			: [
					sql`REVOKE ALL ON ALL TABLES IN SCHEMA ${ident(schema)} FROM ${ident(appUser)}`,
					sql`GRANT USAGE ON SCHEMA ${ident(schema)} TO ${ident(appUser)}`,
					sql`GRANT SELECT, UPDATE, DELETE ON ${ident(schema)}.${ident(OUTBOX_TABLE)} TO ${ident(appUser)}`,
					sql`GRANT SELECT, DELETE ON ${ident(schema)}.${ident(AUDIT_TABLE)} TO ${ident(appUser)}`,
				]),
	];
	for (const statement of statements) {
		// raw-sql: runs the grants built above.
		await db.execute(statement);
	}
}

async function appliedMigrations(
	db: PluginDb,
	schema: string,
): Promise<number> {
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
