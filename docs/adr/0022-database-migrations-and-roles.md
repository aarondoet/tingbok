# ADR 0022: Every instance migrates at startup; schema compatibility range; migrator and app logins

- Status: accepted
- Date: 2026-12-02

## Context

Tingbok runs as several identical instances on one PostgreSQL database (stateless instances, rolling upgrades). Its schema changes follow expand/contract: a release only adds or relaxes schema; dropping, renaming or tightening ships in a later release, once no running code needs the old shape. Three questions follow:

- **Who applies migrations, and when?** A separate one-off migration step before the rollout is the classic answer. But it is one more thing to run in every deployment, and nothing breaks if each instance applies pending migrations itself, as long as only one does so at a time.
- **How does an instance know that it may take traffic?** During a rolling upgrade, old instances run against a schema that new code has migrated. After an expand migration that is fine. After a contract migration, old code may use a column that is gone. An instance must report "not ready" when the schema is outside what its code supports.
- **Which database login does what?** Least privilege calls for a login that serves requests without DDL rights (and, later, with only `INSERT` and `SELECT` on the audit log), separate from a login that owns the schema and migrates it.

Verified with Drizzle `1.0.0-rc.6` on PostgreSQL 19: Drizzle's migrator applies all pending migrations in one transaction and records each one in `drizzle.__drizzle_migrations` in that same transaction, but takes no lock itself. Its v1 migration layout is one folder per migration, `drizzle/<timestamp>_<name>/` with `migration.sql` and a generated `snapshot.json`. PostgreSQL 18 and later generate UUIDv7 natively with `uuidv7()`.

## Decision

**Migrations at startup.** Every instance applies pending core migrations at startup, before it serves anything. It takes a session-level advisory lock on a dedicated connection, so concurrent instances take turns; a run that finds everything applied changes nothing. If the instance cannot migrate (the database is unreachable, a migration fails, privileges are missing), it logs why and exits with code 1, and the orchestrator restarts it. There is no `MIGRATE_ON_START` switch. `node build/migrate.js` does the same on demand, for operators who want to migrate before a rollout. The image ships `drizzle/`. The multi-instance compose example has no separate migrate service.

**Schema version and compatibility range.**

- The *schema version* of a database is the number of applied core migrations (rows in Drizzle's migrations table), so it commits atomically with the migrations.
- The *code version* is the number of migrations the running code ships in `drizzle/`.
- A one-row table `schema_version (compatible_from)` holds the lowest code version the schema still supports. A contract migration raises it with its own SQL statement (a hand-written migration), so the change and the record commit together.
- An instance is in range when `compatible_from ≤ code version ≤ schema version`. `GET /readyz` reports a `database` and a `schema` check, and answers 503 when either fails.

**Logins.** `DB_USER` serves requests. The optional `DB_MIGRATE_USER` and `DB_MIGRATE_PASSWORD` (a secret) name a separate login that owns the schema and migrates it. When they are set, the instance migrates as that login and then grants `DB_USER` exactly its privileges on the core tables: read and write by default, less where the code's privilege map says so (`schema_version`: `SELECT` only). Before granting, it revokes everything, so the grants follow the code on every start. When they are not set, `DB_USER` migrates and owns the schema: simpler, but less strict. With the separate login, instances still hold DDL credentials; only the pool that serves requests lacks DDL rights.

**Helpers that come with it.** Primary keys are UUIDv7 from PostgreSQL's `uuidv7()` through a column helper `id()`. A small in-repo generator (RFC 9562, injectable clock and randomness) covers IDs needed before an insert. `instance_setting (key, value jsonb, version, updated_at)` holds instance-wide settings, read and written through typed helpers that validate with a Valibot schema per key and offer compare-and-set on `version`. The pool size is `DB_POOL_MAX` (default 10).

**Seeds.** `npm run seed` fills a development database with demo data. A seed is a named, idempotent function. All seeds of a run share one transaction under an advisory lock and get a clock and reproducible randomness (`--seed <n>`). Seeds are bundled into `.dev/` only, never into `build/` or the image (checked by `scripts/check-no-test-routes.ts`), and they refuse to run with `NODE_ENV=production`.

## Consequences

- Deployments need no migration step. Every instance needs credentials that can migrate: either `DB_USER` owns the schema, or every instance also gets `DB_MIGRATE_USER`/`DB_MIGRATE_PASSWORD`.
- Any process that starts the server needs a reachable database, including the end-to-end tests. Their launcher (`tests/e2e/server.ts`) creates a scratch database on the server named by `DB_*`, or starts a Testcontainers `postgres:19`.
- A contract migration must be a hand-written migration that also raises `schema_version.compatible_from` to the first code version that no longer needs the old shape. Instances older than that report not ready.
- Readiness compares counts of migrations, so migrations must never be removed or squashed once released.
- A core table that the app login must not fully write needs an entry in the privilege map (later, for example, the audit log: `SELECT, INSERT`).
- Plugin schemas and roles (one login per plugin) are created by the plugin runtime, not by this mechanism. The migrating login creates them, so it needs `CREATEROLE` once plugins are enabled; see ADR 0036.
