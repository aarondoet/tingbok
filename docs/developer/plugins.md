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

## Developing a plugin outside this repository

The SDK is not on a package registry. Every GitHub Release attaches the packed SDK, `plugin-sdk-<version>.tgz`, with `plugin-sdk-<version>.tgz.sha256`. Use the SDK of the release your instance runs.

1. **Verify the download:** `sha256sum -c plugin-sdk-<version>.tgz.sha256`.
2. **Lay out the project** like `tests/fixtures/external-plugin` in the repository: a `package.json` with the `tingbokPlugin` block (the plugin ID and its entry points), `manifest.ts`, `server.ts`, `client.ts` and `messages/<locale>.json` for `en` and `de`.
3. **Install the SDK and its peers.** The tarball's `package.json` lists the peer dependencies with their ranges; install them next to it, for example `npm install ./plugin-sdk-<version>.tgz valibot svelte drizzle-orm postgres tailwind-variants temporal-polyfill semver @aarondoet/svelte-enhanced-form`. npm installs the required peers itself, so list the optional ones (`typescript`, `vite`, `temporal-polyfill`) when you use them.
4. **Generate the message module:** `npx tingbok-plugin i18n` writes `i18n.gen.js` and its types from your `messages/` folder. Run it after every change to the messages and do not edit the file. The host compiles plugin messages when it installs the plugin; in tests, replace `i18n.gen.js` with message references, as the fixture does with `vi.mock`.
5. **Typecheck:** `npx svelte-check --tsconfig ./tsconfig.json`.
6. **Test:** a `vitest.config.ts` with the Svelte plugin and the testkit preset, `pluginTesting({})`, which resolves the components' texts to the catalogue shipped with the SDK. Render components on the server with `svelte/server`, and call `setContextProvider` from `@tingbok/plugin-sdk/i18n` first, because the host sets the locale in its layout and a test has to set it itself. Run the conformance checks with `conformanceChecks` and `databaseFromEnv(process.env)`. The database is a PostgreSQL 19 server; the `DB_*` variables name it, and its login must be allowed to create roles and schemas, as the app's migrating login is.

The repository checks this flow on every pull request (`sdk:pack-smoke`, run locally with `node scripts/sdk-pack-smoke.ts <scratch-dir> <tarball-dir>` and the `DB_*` variables set): it packs the SDK, installs it into a copy of the fixture outside the workspace, and runs steps 4 to 6 there, then resolves every export.

### Starting from the template and checking the folder

`tingbok-plugin new <namespace>:<name>` writes the template into a new folder `<name>` in the current directory. The namespace is yours (`builtin` is reserved), and the id is `<namespace>:<name>`. The command refuses a folder inside a Tingbok checkout (a folder or an ancestor that holds `plugins.config.ts`) and a folder that already holds files. The template's `package.json` depends on the SDK tarball of the same version, `https://github.com/aarondoet/tingbok/releases/download/v<version>/plugin-sdk-<version>.tgz`, and its manifest's `apiVersion` is `^<version>`.

`tingbok-plugin check` run in a plugin folder fails when the folder holds a host file (`plugins.local.ts`, `plugins.config.ts`, `.env*`, `.dev/` or `build/`), when a dependency is a `file:` path, when its `package.json` lacks the `tingbokPlugin` field, or when its messages are not valid JSON objects. With `--host <path>` (a clone of this repository) it also runs the host's checks on the folder: the manifest, whether its `apiVersion` admits the host's SDK, and whether its public-API snapshot (`api.snapshot.json`) is up to date and versioned against the base commit (`BASE`, default `origin/master`). Run it before you push the plugin's repository.

### Running a plugin in the host while you develop it

Keep the host (a clone of this repository) and the plugin side by side, and list the plugin's folder in the host's git-ignored `plugins.local.ts`:

```ts
// plugins.local.ts, in the host
export default [{ path: "../budget" }];
```

`npm run dev` in the host then loads the plugin from its folder, with its own `node_modules` (the SDK comes from the plugin's install, as in step 3). The plugin repository never holds a host file. Only `path:` entries load in development; a git reference or an npm package is installed by the image builder instead. The list is read when the development server starts, so restart it after adding or removing an entry.

While the server runs, a change to the plugin takes effect without a restart:

- a manifest or a message: the page reloads with the new texts;
- a client entry or component: the open page updates in place, and its state stays where Svelte keeps it;
- a server entry, or a server module it imports: its `setup` runs again. Its routes, actions, hooks and jobs are replaced, and a request in flight finishes on the old code. Timers and other in-process state that `setup` created are not cleaned up, so keep scheduled work in the job queue; a fresh `npm run dev` is the check that matters;
- a new migration file: applied when the plugin is next enabled or the host restarts.

A `setup` that throws keeps the plugin disabled until the file is fixed, and the error appears in the development overlay. The production build contains none of this.
