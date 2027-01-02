---
name: add-plugin
description: Create a new plugin, built-in (in this repository), official (`plugins/`, not in the default build), third-party (its own repository, from the SDK template) or test fixture, with its manifest, server and client entries, own database schema, actions, environment variables, messages, docs and tests, using only the public SDK.
---

# Add a plugin

Read `.claude/rules/plugins.md` first. Every plugin uses **only the public SDK** (`@tingbok/plugin-sdk`), built-in or not. The full guide for authors outside this repository is `docs/en/plugin-development.md`; operators install plugins as `docs/en/installing-plugins.md` describes.

## 0. Which kind?

| Kind | Where it lives | Id | Registered in |
| --- | --- | --- | --- |
| **Built-in** | `src/plugins/builtin/<name>/` | `builtin:<name>` | `plugins.config.ts` (append-only) |
| **Official** | `plugins/<name>/` | `tingbok:<name>` | nowhere: the scripts and CI find the folder; for development, your git-ignored `plugins.local.ts` |
| **Third-party** | a repository of its own, outside any host checkout | `<namespace>:<name>`, never `builtin` | the host's git-ignored `plugins.local.ts` in development, the image builder in production |
| **Test fixture** | `tests/fixtures/plugins/<name>/` | any | joins the build only with `TINGBOK_TEST_ROUTES=1` |

Ask first (`ask-first.md`) if the plugin needs a new SDK surface, a core change or a data-model change in core: new SDK surface must be additive and is listed in the pull request.

## 1. Create the folder

- **Third-party:** `tingbok-plugin new <namespace>:<name>` writes the template (`packages/plugin-sdk/template/`) into `./<name>`, then `npm install`, `npm run i18n`, `npm run typecheck`, `npm test`. Before the first release, pack the SDK from the host (`npm run pack -w @tingbok/plugin-sdk`) as `docs/en/plugin-development.md` ("Before the first release") describes, and put the release tarball URL back before committing. Add it to the host's `plugins.local.ts` (`export default [{ path: "../<name>" }];`), run `npm run dev` in the host and enable the plugin at `/admin/plugins`; its pages are under `/x/<ns>/<name>/`. Commit `package-lock.json`, never a `file:` dependency. `npx tingbok-plugin check` (`--host <path>` for the host's checks) verifies the folder.
- **Built-in / fixture:** copy the shape of a small built-in (`todos`, `search`).

Files in the folder:

| File | Purpose |
| --- | --- |
| `package.json` | The `tingbokPlugin` block: `id`, `manifest`, `server`, `client`, and `binaries` for programs that cannot be bundled (address, SHA-256 and file for each platform; `ctx.binaries.path`). The build reads the id from here, before evaluating any code, and checks it equals the manifest's. A built-in's name is `@tingbok/builtin-<name>`, `private`, `type: module` |
| `manifest.ts` | `definePlugin({ … })`, see step 2 |
| `server.ts` | `defineServer({ manifest, actions, setup })` |
| `client.ts` | `defineClient(({ ui }) => …)` if it has UI, with `.svelte` components through `lazy` |
| `schema.ts` + `drizzle/` | Its tables and migrations (step 4) |
| `messages/en.json`, `messages/de.json` | Its own messages. A large plugin may split them into topic files: `messages/en/<topic>.json`, `messages/de/<topic>.json` (both layouts may be mixed; the files of a locale are merged) |
| `docs/en/<name>.md`, `docs/de/<name>.md` | Its guide |
| `api.snapshot.json` | Generated public API (step 8) |
| `testing.ts`, `*.test.ts` | Test helpers and tests |

`i18n.gen.js` and `i18n.gen.d.ts` are generated and never edited: `npm run i18n:gen` in the host, `npm run i18n` (`tingbok-plugin i18n`) in a third-party plugin, which git-ignores them.

## 2. Manifest

`definePlugin` takes:

- `id`, `version` (starts at `0.1.0`), `apiVersion` (the SDK range, e.g. `^0.0.0`), `title: m.title`, `description: m.description` (from `./i18n.gen.js`).
- `dependencies: { required, optional }` (also `recommended`): maps from plugin id to a SemVer range. A built-in dependency must be satisfied by the bundled version or the build fails; order follows dependencies. Prefer `optional` and degrade gracefully when the plugin is not enabled.
- `ruleActions`, `ruleTriggers`: `{ id: "<ns>:<name>/<part>", label: m.…, config }`, what a meeting type's rules can run and wait for; report a trigger with `ctx.rules.fire`.
- `permissions`: `{ id: "<ns>:<name>.<perm>", scope, rule?, label: m.… }`.
- `settings: { global, meetingType, user }`: Valibot object schemas. Give each field `v.title("plugin_<ns>_<name>_setting_…")` (the message key), a default through `v.optional(…, default)`, `v.metadata({ inherit: true })` for an optional per-type override. `secret` fields are encrypted, never returned to the client and redacted from audit logs.
- `env` and `secrets`: the environment variables the plugin reads, each a Valibot schema of the text (`secrets` for confidential values, given as `NAME`, `NAME_FILE` or a mounted secret). Names are upper case, do not end in `_FILE`, belong to one plugin and carry the plugin's prefix. `outboundAllowList` from the SDK declares the allow-list `ctx.http` applies (at most one). Values reach the server as typed `ctx.env` (ADRs 0068, 0069). Also document each variable in the plugin's guide.
- `syntax`: one block contribution or a list (`lang`, `schema`, `bare`, `body`, `nesting`, `insert`, `docs`, `identity`; see `add-block-type`).
- `docs: { dir: "docs" }`, hook points and routes the plugin declares.

## 3. Server

- `defineServer({ manifest, … })`: the manifest is required, so `ctx.env` is typed.
- Reach other data only through the context: `ctx.protocols` (reads, `edit`, `create`, `changeStatus`, `publish`; what the plugin writes in hooks, jobs or `asSystem` needs `protocolAccess` in the manifest), `ctx.types`, `ctx.access` (`canRead`, `canReadInternal`: ask before returning text the plugin stored from a protocol), `ctx.users`, `ctx.plugins` (another plugin's exports; only declared dependencies), `ctx.hooks`, `ctx.events`. Never import core tables or another plugin's tables or source.
- All of these answer for whoever the code acts for (ADR 0081): the caller in actions and routes, the system in hooks, events, jobs and `setup`. Use `ctx.asSystem(fn)` only on purpose, and test each action and export as a user without rights (`host.as(actor, fn)`).
- Own data: `ctx.db` (its own role and pool, its own schema). Use the transaction the handler gets, not the pool, inside a handler.
- Outbound requests only through `ctx.http`; secrets through `ctx.secrets` or the manifest's `secrets`; the plugin's own files through `ctx.storage`, those of protocols through `ctx.attachments` (`protocolAccess: ["attachments"]` for changes at system level); time-based work as keyed jobs through `ctx.jobs`; time zones from `ctx.time.getTimezone`; `Temporal` from `@tingbok/plugin-sdk/time`, never `Date`.
- **No process-local state** (`stateless-instances.md`): no timers, in-memory caches or rate limits, no singletons that assume "only me". After hooks and event handlers are delivered at least once: make them idempotent.
- **Hooks:** `before` may patch or veto, `after` goes through the outbox, `resolve` returns a value. Observe another plugin's event with `ctx.hooks.after("<ns>:<name>/<event>", …)` only for the plugin itself or a declared dependency.
- **Actions** (client calls): `actions: { name: { input, output } }` in `defineServer`, then `ctx.actions.define(name, { input, output, permission, handler })` in `setup`. Valibot schemas, a permission on each. The client calls them through `callPluginAction` (`usePluginActions`). Writes run in one transaction; side effects go through the outbox. Plugin HTTP routes (`ctx.routes.add`, under `/api/v1/plugins/<ns>/<name>/`) are only for external APIs, webhooks and feeds.
- Options objects for any method with three or more parameters.

**Offer a surface of its own.** Other plugins can only build on what this one offers, and their authors cannot change it. A new plugin therefore ships:

- **read and write exports** (returned from `setup`, typed in `types.ts`) for what its pages can show and do;
- **an event** (`after` point) for each change that others may react to;
- **a veto** (`collect` point whose handlers return a reason) before each important action, such as deciding, sending or deleting;
- **slots and replaceable components** on its own pages and cards: `Slot` and `Replaceable` from `@tingbok/plugin-sdk/client`, declared in the manifest's `slots` and `components` and typed through `PluginSlots` and `PluginComponents` (ADR 0082).

Declare each point in the manifest's `hookPoints` and fire it: a declared point that nothing fires is reported by `npm run plugin:versions` and fails `tests/tooling/plugin-surface.test.ts`.

## 4. Database

1. `schema.ts` uses `pgSchema("plugin_<ns>_<name>")` (the id with `:` as `_`; hyphens stay, unlike in message keys; `pluginSchemaName` in the SDK is the rule). The host creates the schema and the login role; the migration does not.
2. Generate the migration: drizzle-kit needs a config that points at the plugin schema and lives where `drizzle-kit` resolves, i.e. in the plugin's own folder (third-party) or briefly in the host root (built-in; delete it afterwards):

   ```ts
   import { defineConfig } from "drizzle-kit";
   export default defineConfig({
   	dialect: "postgresql",
   	schema: "./schema.ts",
   	out: "./drizzle",
   	schemaFilter: ["plugin_<ns>_<name>"],
   });
   ```

   `npx drizzle-kit generate --config <file> --name <short-name>` writes `drizzle/<timestamp>_<name>/migration.sql` and `snapshot.json`. Never edit a `snapshot.json`. A first migration starts with the comment `-- The schema itself is created by the host when it provisions the plugin.` Running the command again must say there is nothing to change.
3. Follow `add-migration` for expand/contract, hand-written SQL (`-- raw-sql: <reason>`) and invariants in the database. Migrations run per plugin, in its own schema, under an advisory lock, on enable and upgrade; a failed migration leaves the plugin disabled.
4. Built-ins: a plugin never reads core tables. Query style follows `code-style.md` (`db.query` first).

## 5. Client

Register every component through `lazy` (`const Page = lazy(() => import("./Page.svelte"))`, from `@tingbok/plugin-sdk/client`), and import nothing large in `client.ts`: it is on every page, and `npm run size` fails when a page grows over 150 kB. `defineClient(({ ui }) => …)`: `ui.route(path, Component, { title })` (pages are served under `/x/<ns>/<name>/…`), `ui.navItem`, `ui.slot`, `ui.dashboardWidget`, `ui.render(lang, Editor, { view })` (a block in the editors' preview and, as `view`, where a protocol is read: rendered on the server, with data from `ctx.views.define(lang, { load })` in the server entry, which runs for the reader), `ui.settingsPanel("user" | "admin", …)`, `ui.settingWidget`. Components use the SDK's `/ui` components and `m.<key>` messages (`components.md`, `a11y.md`: both pointer modes, axe, keyboard).

## 6. Messages and docs

- Every user-facing string is a message, complete in `en` and `de` (`i18n.md`). Keys in the plugin's `messages/` are written without the prefix; the build adds `plugin_<ns>_<name>_`. Translations of messages the plugin does not own go in `translations/<locale>.json` with full keys.
- The guide is `docs/<locale>/<name>.md` with front matter `title`, `order`, `audience` (`user`, `admin` or `developer`), identical headings in both locales, and `docs: { dir: "docs" }` in the manifest. The guide covers what it does, its settings, its permissions and its environment variables. Built-ins: `npm run docs:completeness-check` and `npm run i18n:check`.

## 7. Register it

- **Built-in:** append the folder to `plugins.config.ts`; add the id to a configuration in `tests/matrix/configurations.ts` (`tests/tooling/plugin-matrix.test.ts` fails otherwise); add each page to `tests/e2e/sweep-routes.ts` (and the guide at `/docs/plugins/builtin/<name>`); add a row to `docs/progress.md` in the same pull request; add a `docs/decisions.md` line and an ADR where the owner decided something (`write-adr`).
- **Official:** nothing to register. Follow "Official plugins" in `CONTRIBUTE.md` (copy the shape of `tests/fixtures/official-plugins/sample`): version `0.0.0` in `package.json` and the manifest, the SDK and the host's packages as optional peer dependencies, bundled packages as `devDependencies`, a lockfile of its own (`npm install --package-lock-only --workspaces=false` in the folder) and `npm install` in the root for the root lockfile. Its end-to-end tests in `tests/e2e/` cover each page with `expectAccessible`. Add a row to `docs/progress.md`.
- **Third-party:** nothing in this repository changes. Operators name it with a specifier (`github.com/<owner>/<repo>[/<subdir>][@<ref>]`, `https://…`, `npm:<package>`, `path:<folder>`); a release is a git tag `vX.Y.Z` (or `<subdir>/vX.Y.Z`, ADR 0076) equal to the manifest `version`, with a committed `package-lock.json` and no runtime dependency that cannot be bundled (ADR 0045).

## 8. Tests

Follow `write-tests`.

- **Conformance:** `conformanceChecks({ plugins: [plugin, …dependencies], id, database })` from `@tingbok/plugin-sdk/testing`. The `TestPlugin` is `{ manifest, server, migrations }`, where `migrations` is the absolute path of the `drizzle/` folder.
- **Messages in tests:** `vi.mock("./i18n.gen.js", …)` with references built from `messages/en.json` (built-ins: `sampleMessages("plugin_<ns>_<name>_", Object.keys(en))` from `tests/helpers/plugin-samples.ts`). A plugin that splits its messages into folders adds `messages/english.ts` (see `src/plugins/builtin/calendar/messages/`), which merges `en/**/*.json` with `import.meta.glob`, and imports that instead of `en.json`. Call `setContextProvider` from `@tingbok/plugin-sdk/i18n` before rendering a component on the server.
- **Unit** tests of its logic (time, parsing, rules first), **integration** tests against its schema with `createTestHost` (`host.action`, `host.db`, `host.deliverEvents`, a `FakeClock`; role isolation: it cannot read core tables), **component** tests with `expectNoAxeViolations` and both pointers, an **e2e** journey, a **multi-instance** test for shared state (`multi-instance-test`), and **confidentiality** tests for every read path that touches protocol text.
- Built-ins reach 100% coverage with the core layers (`useTestDatabase()` from `tests/helpers/postgres.ts`). A third-party plugin runs `npm test` in its own folder: without `DB_NAME` it starts a PostgreSQL container, otherwise it uses the `DB_*` variables.
- Fakes for outside services: `startFakeCaldav`, `startFakePrinter`, `startFakeMail` from `@tingbok/plugin-sdk/testing`.

## 9. Finish

1. **API snapshot and version:** `npm run plugin:api` writes `api.snapshot.json` of the built-ins. For a third-party plugin run `node scripts/plugin-versions.ts --plugin <folder> --write` in the host (the check is `tingbok-plugin check --host <path>`) and commit the snapshot in the plugin. A change to actions, hooks, settings, permissions, events, syntax or exports bumps the manifest `version` (before 1.0 any change is a minor bump; ADR 0042). `npm run plugin:versions` checks it, as the `plugin-versions` CI job does. **Official:** `npm run official:api` writes the snapshot, and the changeset raises the version, never you; `npm run official:check` checks both.
2. **Changeset** for a built-in, naming `"tingbok"`, or for an official plugin, naming `"@tingbok/plugin-<name>"` (`add-changeset`); a third-party plugin keeps its own changelog.
3. **Verify:** built-in `npm run verify` (`run-verify`); also `npm run plugin:env`/`plugin:actions` when the manifest or actions changed (`npm run check` runs them). Third-party: `npm run typecheck`, `npm test`, `npx tingbok-plugin check`.
4. Branch, commits and pull request as `.claude/CLAUDE.md` says (built-in).
