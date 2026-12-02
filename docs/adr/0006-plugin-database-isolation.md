# ADR 0006: Plugin database isolation through one PostgreSQL role and schema per plugin

- Status: accepted
- Date: 2026-12-02

## Context

Plugins store their own data, and third-party plugin code must be assumed hostile. Isolation must therefore hold even against code that tries to escape it. A wrapper that runs `SET ROLE` on a shared connection does not hold: the plugin could run `RESET ROLE`.

## Decision

Each plugin gets its own PostgreSQL schema `plugin_<ns>_<name>` and its own login role of the same name, with privileges on that schema only (no grants on `public` or on other plugins' schemas), and its own small connection pool. The role's password is derived deterministically from `SETTINGS_ENCRYPTION_KEY` and the plugin id, so every instance derives the same one.

## Consequences

- PostgreSQL enforces the isolation; a plugin cannot read core or other plugins' tables even with raw SQL.
- Plugins reach other data only through the SDK (protocol reader, people, hooks).
- Each enabled plugin adds a small pool per instance; pool sizes are kept small.
- Migrations create and update the roles; uninstall and purge drop schema and role.
