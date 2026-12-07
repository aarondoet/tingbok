# Testing a plugin

Written for: plugin authors who test a plugin built on `@tingbok/plugin-sdk`.

The SDK's testkit runs your plugins with the same runtime the application uses: the same dependency resolution, the same schema provisioning and grants, the same hook engine and server setup. A plugin that passes its tests and the conformance checks behaves the same in the application. The testkit needs a PostgreSQL database; the examples below use the database variables the repository's own tests use (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`). Without `DB_NAME`, the repository's test helper starts a PostgreSQL container with Testcontainers instead.

## The three entry points

| Import | What it gives you |
| --- | --- |
| `@tingbok/plugin-sdk/testing` | `createTestHost` (runs plugins in one process over a real database), `conformanceChecks` (the checks every plugin passes), `databaseFromEnv` (the database from the `DB_*` variables) and `FakeClock` (a clock you set). |
| `@tingbok/plugin-sdk/testing/vite` | `pluginTesting({ generatedDir })`, a Vite plugin for Vitest. It maps the SDK components' message imports to a compiled core catalogue and processes the theme stylesheet, so components render in component tests. |
| `@tingbok/plugin-sdk/runtime` and `/runtime/server` | The runtime itself, for tests of its pieces. `@tingbok/plugin-sdk/runtime/database` is Node only. |

## Run your plugins in a test host

```ts
import { createTestHost, databaseFromEnv, type TestPlugin } from "@tingbok/plugin-sdk/testing";
import manifest from "./manifest.ts";
import server from "./server.ts";

const plugin: TestPlugin = { manifest, server };

const host = await createTestHost({
	plugins: [plugin],
	database: databaseFromEnv(process.env),
});
try {
	// host.order: the plugins that run, dependencies first.
	// host.failures: plugins that are enabled but could not start, with the reason.
	// host.action(id, name): a registered action, with its permission.
	// host.db(id): the plugin's own database handle, connected as its role.
	// host.exportsOf(id): the exports of a running plugin.
	// host.events and host.logs: what the plugin emitted and logged.
	// host.enqueued: the jobs the plugin enqueued. The queue does not run them.
	// await host.deliverEvents(): runs the `after` handlers of the recorded events.
} finally {
	await host.close();
}
```

`createTestHost` takes the same plugins, enablement and global settings the application would get. `plugins` lists every installed plugin; `enabled` lists the ones the administrator enabled (default: all of them). A plugin whose migrations fail, or whose `setup` throws, is listed in `host.failures` and does not run, as in the application.

A plugin's `migrations` is the absolute path of its Drizzle migrations folder, when it has one.

## Run the conformance checks

Every plugin passes the same checks. Register them in one of your test files:

```ts
import { conformanceChecks, databaseFromEnv } from "@tingbok/plugin-sdk/testing";
import { it } from "vitest";

const plugins = [plugin /* and the plugins it depends on */];

for (const check of conformanceChecks({
	plugins,
	id: "acme:notes",
	database: () => databaseFromEnv(process.env),
})) {
	it(check.name, check.run);
}
```

The checks are:

- the manifest is valid and names the plugin's own id;
- the plugin resolves its dependencies and runs;
- every permission it declares is registered, without conflicts;
- for each declared dependency, the plugin behaves correctly with the dependency below, inside and above its range: a required dependency outside its range blocks the plugin; an optional one leaves it running with a warning; a recommended one leaves it running with a hint;
- a second provisioning applies no migration;
- the plugin's role reaches its own schema and its own outbox, and nothing else: no core table, no other plugin's table, and its outbox cannot be read back;
- its events can be redelivered without failing;
- a read of a plugin it does not declare as a dependency is reported.

The checks cover the features this release implements. Each feature that a plugin can use gets its check when it ships; a plugin that passes today may still need a check for a later feature.

## Component tests

Import the message modules of your plugin in component tests by mocking its generated `i18n.gen.js`, as the repository's sample does (`tests/helpers/plugin-samples.ts`). In your Vitest configuration, add the preset:

```ts
// vitest.config.ts
import { pluginTesting } from "@tingbok/plugin-sdk/testing/vite";

export default {
	plugins: [pluginTesting({ generatedDir: "../tingbok/src/lib/i18n/generated" })],
};
```

`generatedDir` is the compiled core catalogue of the application (`src/lib/i18n/generated`), which holds the core messages the SDK's components use.

## Clocks

Inject the clock instead of reading the system time. `FakeClock` is the testkit's clock; pass it as `clock` to `createTestHost`:

```ts
import { FakeClock } from "@tingbok/plugin-sdk/testing";

const clock = new FakeClock();
const host = await createTestHost({ plugins, database, clock, timeZone: "Europe/Berlin" });
```

The testkit has no other fake services yet. Mail, printer, calendar and the other host services are not modelled: a plugin that uses one of them gets the same unavailable error as in the application.

## Running the tests

- Start a database with `docker compose -f docker-compose.dev.yml up -d` in the repository, or point the `DB_*` variables at a server where the user may create databases.
- Each test file gets its own scratch database from the repository's test helper; your own tests create their databases the same way.
- The tests need no network: the testkit does not call out.

## Public API and versions

A plugin's `version` describes its public API: the exports of its server and client entries, its actions and their permissions, its events, permissions, hook points, frontmatter keys, syntax contribution and settings keys. Each built-in plugin keeps an `api.snapshot.json` next to its `package.json`, generated from its code:

- `npm run plugin:api` writes the snapshots. Commit the changed file with the change that caused it.
- `npm run plugin:versions` checks them. The `plugin-versions` job in CI runs the same check on every pull request, against the base branch (or the commit in `BASE`).

The bump rules:

- removing or changing any part of the API is a **major** bump;
- adding a part is a **minor** bump;
- a fix that changes no part of the API is a **patch** bump, which the check does not require.

The check fails when the snapshot is out of date, when the version does not reach the bump the change needs, and when the version goes down.

What the snapshot cannot see: routes and jobs are not part of it yet. A type in an export is compared as TypeScript prints it, so a rename of a type alias counts as a change. To read the API, the check runs `setup` once with stub services: use the database or another host service only in the actions and handlers, never while `setup` runs.

## Sample plugins

The repository's sample plugins are in `tests/fixtures/plugins/`:

- `example-hello` (`example:hello`): an action with a permission, a route, a setting, a page and a confirmation dialog;
- `example-lib-v1` and `example-lib-v2` (`example:lib`): one plugin in two versions, with different exports;
- `example-consumer` (`example:consumer`): reads `example:lib` through its exports, with an optional dependency on it;
- `example-lang-fr` and `example-ja-only`: translations of another plugin's messages, and a plugin with a single language.

They exist for the repository's tests and are not part of the SDK. Read them as examples of the manifest, server, client and message files.
