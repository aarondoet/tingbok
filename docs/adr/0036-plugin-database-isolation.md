# ADR 0036: Plugin database isolation: schema, login role, migrations and the event relay

- Status: accepted
- Date: 2026-12-06

## Context

A plugin keeps its own tables. Without a boundary it could read core's data (users, sessions, the audit log) or another plugin's tables, and one plugin's failing migration could leave the others' schemas half-changed. The design fixes the outline: each plugin gets a schema `plugin_<ns>_<name>` and a login role of the same name, with privileges on that schema only; the role's password is derived from the settings key and the plugin id, so every instance connects without sharing state; migrations run under an advisory lock with a table of their own in the plugin's schema; and events cross the boundary through an outbox in the plugin's schema, relayed into the core outbox (ADR 0030). Four points were not settled, and the project owner decided them before the code was written:

- **Who creates the roles.** Creating a login role needs `CREATEROLE`, which no login had (ADR 0022 grants `DB_USER` and `DB_MIGRATE_USER` only their table privileges). The migrating login creates each plugin's schema and role, owns the schema and runs its migrations. A deployment with a separate migrating login grants `CREATEROLE` to that login only. In a single-login setup `DB_USER` has it too, so the serving login can create and alter roles; that is the price of the single-login setup, which ADR 0022 already calls less strict.
- **How the acceptance checks for enablement are met.** The enabled-set store belongs to the enable action (P3-9). The provisioning and migration functions here return typed results and roll back a failing migration; the disabled state is asserted when the store exists.
- **Pool settings.** `PLUGIN_DB_POOL_MAX` (2 connections per plugin) and `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` (60).
- **Purge.** For a disabled plugin only, one transaction copies its pending events into the core outbox, locks its outbox, drops its schema and its role, and writes the audit entry.

## Decision

**Names and passwords.** The plugin id `namespace:name` maps to the schema and the role `plugin_<namespace>_<name>`, which must fit PostgreSQL's 63 bytes. The id's pattern has no underscores, so the mapping is unique. The role's password is HKDF-SHA256 of `SETTINGS_ENCRYPTION_KEY` with the context `tingbok/plugin-db/<id>`, base64url-encoded, so it needs no escaping in the `ALTER ROLE` statement.

**Provisioning** (`provisionPlugin`, on enable and on upgrade, before setup). As the migrating login, on one connection that holds a session advisory lock keyed by the plugin: create the schema if it is missing, create the role if it is missing (`LOGIN`, no superuser, no `CREATEROLE`, no `CREATEDB`, `NOINHERIT`), set its password, create the host-managed table `_outbox`, then run the plugin's migrations with Drizzle's migrator in the plugin's schema, with its migrations table `_migrations` there. The connection's search path is the plugin's schema while the migrations run. A failing migration rolls back everything it changed (Drizzle runs a run in one transaction) and throws a `PluginDatabaseError`; the caller keeps the plugin disabled. Afterwards the grants are re-applied, so they follow the migrations.

**Privileges.** The plugin's role gets `USAGE` on its schema, `SELECT, INSERT, UPDATE, DELETE` on its own tables and `USAGE, SELECT` on its sequences. It gets nothing on `_migrations`, and only `INSERT` on `_outbox`, so it cannot read or delete events it emitted. It has no grant on `public` or on another plugin's schema, and it cannot `SET ROLE` or `SET SESSION AUTHORIZATION` to another login. When the app login differs from the migrating login, that login gets `USAGE` on the schema and `SELECT, UPDATE, DELETE` on `_outbox`, which the relay needs: it claims rows with `FOR UPDATE`. It gets nothing on the plugin's tables.

**Events.** A plugin inserts into its `_outbox` in its own transaction, so an event exists exactly when the change committed. `_outbox` has a UUIDv7 primary key and a check that the name has the core outbox's format. The relay job (`core:plugin-db/relay`, every minute, one instance at a time through the queue's schedule) takes batches of up to 100 rows with `DELETE … RETURNING` over `FOR UPDATE SKIP LOCKED`, and records each in `event_outbox` under the plugin's own id, with `ON CONFLICT DO NOTHING`, and enqueues the dispatcher, all in one transaction. A crash rolls the batch back, so nothing is lost; a row recorded twice is recorded once. Events reach handlers at most a minute after the commit, which is the relay's schedule.

**Purge** (`purgePlugin`, for a disabled plugin). As the migrating login, under the plugin's lock, in one transaction: lock the plugin's `_outbox` in `ACCESS EXCLUSIVE` mode (so every plugin write in flight is finished and none can follow), copy its rows into `event_outbox` (the outbox's safety-net dispatch delivers them), drop the schema with `CASCADE`, drop the role and write `core:plugin.purged`. A failure rolls everything back. Without a schema there is nothing left to remove, and nothing happens. The local pool of the plugin is closed afterwards.

**Pools.** Each plugin has a small lazily opened pool on each instance. It connects as the plugin's role with `search_path` set to the plugin's schema, `idle_timeout` from `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` and `max` from `PLUGIN_DB_POOL_MAX`. The connection budget is instances × enabled plugins × `PLUGIN_DB_POOL_MAX`, which the README states, and PgBouncer can sit in front of the pools.

## Consequences

- A deployment that enables plugins needs a migrating login with `CREATEROLE`. The README says so. The login is the one that creates the schemas, so the app login needs nothing new when a separate migrating login is used.
- A change of `DB_USER` after plugins were provisioned leaves the new app login without the relay's grants on their outboxes, because grants are made at provisioning. The upgrade path re-provisions a plugin, which re-applies them; an operator changing the app login re-enables the plugins.
- A plugin's role password is derived from `SETTINGS_ENCRYPTION_KEY`. Rotating that key changes the passwords; the next provisioning sets them again, so a rotation must be followed by re-enabling the plugins.
- The relay has a delay of up to one minute. (Since B19 the transaction that records an event also signals the instances over the bus, and the relay runs at once; the schedule every minute remains for a lost signal.) Plugins cannot enqueue jobs themselves, since they have no grant on the queue's schema.
- Dropping a role in use by another instance's pool is allowed by PostgreSQL. The role has no privileges once its schema is gone, so the pool's remaining connections can run nothing, and they end at their idle timeout.
- Everything here is provisioned by the migrating login, not by the request path, so the serving login never runs DDL.
- The plugin runtime wires these functions to the enable action (P3-9) and to `ctx.db` and `ctx.events.emit` (P3-7). Until then nothing calls them outside tests.
