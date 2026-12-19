# ADR 0041: The plugin runtime and the testkit live in the SDK

- Status: accepted
- Date: 2026-12-07

## Context

The host ran plugins with code under `src/lib/plugin-runtime/` and `src/lib/server/`: dependency resolution, permission registration, activation, the hook engine, server setup, the server context that plugins receive, the registrations of actions, routes, events and jobs, and the provisioning of each plugin's schema and login role. A plugin author who wants to test a plugin needs the same behaviour without the whole application. Two copies of that logic would drift: a plugin that passes tests against a copy of the resolver could still fail in the app, and the reverse.

The plugin contract is public (plugins use only `@tingbok/plugin-sdk`, see ADR 0010 and ADR 0038), so the logic a plugin relies on belongs to that package. The host adds only what the package cannot know: its configuration, its connection pools, its audit log, storage, protocols, its queue and its bus.

Three constraints shaped the move:

- The stateless-instances rule: no process-local state may decide visible behaviour, so the runtime must be pure functions and classes over injected dependencies. The host's instance keeps its state in PostgreSQL and on the bus (ADR 0012, ADR 0029, ADR 0040).
- The browser must import the SDK's root and UI entries without pulling in Node modules. The provisioning code derives role passwords with `node:crypto`, so it is a separate Node-only subpath.
- Plugin database isolation (ADR 0006, ADR 0036): a plugin's schema, login role and `_outbox` are created by one function that both the app and the testkit call, so the testkit proves the same grants the app gives.

## Decision

The shared runtime is in `packages/plugin-sdk/src/runtime/`:

- `@tingbok/plugin-sdk/runtime` (browser-safe): `resolvePlugins` and the `PluginRegistry` (dependency order, version ranges, required, optional and recommended dependencies, cycles, conflicts, warnings and hints), the permission registry with its implications, the activation rules, the hook engine, the settings schema (Valibot fields, redaction), and `setUpServers` and `ServerPlugins` (the version-aware access of one plugin to another's exports).
- `@tingbok/plugin-sdk/runtime/server`: the server context builder (`buildServerContext`) and the registrations (`createRegistrations`), which validate names and write events to the plugin's `_outbox`.
- `@tingbok/plugin-sdk/runtime/database` (Node only): `provisionPluginSchema(db, options)`, which takes a session advisory lock for the plugin, creates its schema `plugin_<namespace>_<name>`, its login role of the same name, its `_outbox` (with the name check of the core outbox), runs its Drizzle migrations and applies the grants. The role's password is HKDF-SHA256 of the settings key with the plugin id as context.

The host injects its own services into these pieces. Each one takes its dependencies as parameters rather than importing the host:

- `createHookEngine<Tx>(deps)` takes the active order, the after-handler registration, the emitter, the logger, the retry limit and the dead-letter recorder.
- `setUpServers<R>` takes the server entries, the registrations, a context factory and the logger. `ServerPlugins` takes `isActive`, `versionOf`, `declaredRange` and an optional `undeclared` callback.
- `buildServerContext(services)` takes the database, logger, configuration, settings store, hooks, registrations and plugin access. A service the host does not provide fails closed with `PluginServiceUnavailable`.

A read of another plugin that the reader does not declare as a dependency is reported through `undeclared` at warn level, whether or not the read succeeds. A plugin's read of its own exports is never reported.

The testkit is `@tingbok/plugin-sdk/testing`:

- `createTestHost({ plugins, enabled?, settings?, database, clock?, timeZone?, baseUrl? })` runs the same resolution, provisioning, hook engine, setup and registrations as the app, in one process, against a real PostgreSQL. Provisioning failures and setup failures are recorded per plugin, and the plugin stays out of the running order, as in the app. The host's audit log, storage, protocols, queue and bus are absent; a plugin that uses them gets the same unavailable error. `after` events are recorded instead of dispatched; `deliverEvents()` runs their handlers, so a test can prove redelivery is safe.
- `FakeClock` was the only fake service in this release. The fake printer, CalDAV and mail services were added later (2026-12-19, see `docs/decisions.md`).
- `databaseFromEnv(env)` reads the repository's `DB_*` variables. The database is created by the same helper the repository's tests use: a Testcontainers `postgres:19` by default, or an external server when `DB_NAME` is set.
- `conformanceChecks({ plugins, id, database })` returns named checks that a plugin's own test file registers with `it`. They cover the manifest, dependency resolution, the behaviour of each dependency kind below, inside and above its range, the permission declarations, idempotent provisioning, database isolation (the role reaches only its own schema and its outbox, and cannot read core tables or other plugins' tables), event redelivery, and undeclared reads. Checks for features that this release does not have are added with those features: lint suppression and quick fixes (P4-16, P4-17), SEO head data (P7-7), the confidentiality reader (P5), and the client exports.
- `@tingbok/plugin-sdk/testing/vite` exports `pluginTesting({ generatedDir })`, a Vite plugin that maps `virtual:i18n/m/<key>` imports to a compiled catalogue the caller supplies, and makes Vitest process `ui/theme.css`. It needs no runtime dependency on Vite.

The SDK's `SettingsForm` moves from the host to `@tingbok/plugin-sdk/ui`, with its messages under the `ui_settings_form_` keys of the core catalogue, so the host and plugins render the same form.

The SDK declares `postgres` as a peer dependency (the testkit's connections) and `vite` as an optional peer (the preset's types).

## Consequences

- The app and the testkit run the same resolution, provisioning, hook and setup code. A plugin that passes the conformance checks has the same schema, grants and version behaviour in the app. The host keeps only its own wiring, which is covered by its integration tests.
- The host must pass the same dependency functions to `ServerPlugins` and `createHookEngine` that the testkit passes. Changes to those contracts are changes to the public plugin contract and to the testkit at once.
- Plugin roles are cluster-wide, but the provisioning lock is per database. Two databases on one server (the testkit's scratch databases in parallel test files) can create the same role at once. Role creation therefore treats the unique-violation and duplicate-object errors as "the role exists" and continues. Any other error still fails provisioning. The app, with one database, never hits this.
- The conformance suite covers what this release implements. A plugin can pass it and still break a later feature until that feature's check is added. Each feature that adds a plugin-visible behaviour adds its check in the same change.
- Tests of a plugin need a PostgreSQL database and Docker or `DB_*` variables, as the repository's own integration tests do.
- Sample plugins are test fixtures under `tests/fixtures/plugins/`, not part of the SDK, so the SDK ships no example code.
- Revisit when a second host embeds the runtime: the injected dependencies are the seam, and they would need to stay stable.
