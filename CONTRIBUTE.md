# Contributing to Tingbok

This guide is for everyone who changes the code: people and coding agents alike. Agents also follow `.claude/CLAUDE.md`, the path-scoped rules in `.claude/rules/` and the step-by-step skills in `.claude/skills/`.

## Setup

1. Install **Node.js 26** (the exact version is in `.node-version`) and Docker.
2. Install dependencies: `npm ci`.
3. Start the development database: `docker compose -f docker-compose.dev.yml up -d` (PostgreSQL 19 on port 5432, Mailpit on 1025/8025). The app migrates it when it starts; `npm run seed` adds demo data.
4. Start the app: `npm run dev`, then open <http://localhost:5173>. `.env.development` holds matching settings; put local overrides in `.env.development.local` (git-ignored).
5. Install Chromium once, for the tests that render PDFs: `npx playwright install chromium`. The browser tests use browsers in a container instead; see "Test browsers".

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload |
| `npm run verify` | Everything CI checks: types, lint, format, tooling tests, all test layers with the coverage gate, build and e2e |
| `npm test` | Unit, component and integration tests with the 100% coverage gate |
| `npm run test:unit`, `test:component`, `test:integration`, `test:multi-instance`, `test:e2e`, `test:tooling` | One layer |
| `npm run size` | Builds the app and checks that no page loads more than 150 kB (gzip) before it is interactive |
| `npm run test:load` | The collaboration load test (not part of `verify`) |
| `npm run test:idp-keycloak` | The groups snapshot against a real Keycloak container (not part of `verify`) |
| `npm run test:fuzz` | The bridge's convergence fuzz test with 10 000 seeded runs (`tests/collab/`); the nightly job runs it, `npm test` runs 500 of them |
| `npm run pack -w @tingbok/plugin-sdk` | Builds the plugin SDK and packs it into `build/sdk/` (the release attaches the same tarball) |
| `npm run test:visual` | Screenshots of the component gallery, with the browser of CI's Playwright image (Docker); `-- --update-snapshots` refreshes the baselines |
| `npm run check` | Type check (`svelte-check`; generates the message modules first) |
| `npm run i18n:gen` / `i18n:check` | Compile the message catalogues / check that they are valid and complete in English and German |
| `npm run lint` | ESLint, including the banned-API rules |
| `npm run format` / `format:check` | Prettier: write / check |
| `npm run build`, `npm start` | Production build and server (`build/server.js`) |
| `npm run config:check` | After a build: validate the configuration, print where each value comes from |
| `npx drizzle-kit generate --name <name>` | Generate a migration from the schema (see `.claude/skills/add-migration`) |
| `npm run seed` (`-- --seed <n>`) | Migrate the development database and fill it with demo data (development only) |
| `npm run screenshots` (`-- --page <id>[,<id>]`) | Regenerate the README screenshots in `docs/screenshots/` (WebP) from the demo seed; see "Screenshots" |
| `npm run docs:screenshots-check` | Every page of the screenshot manifest has an image and the README shows it and references no missing file (a step of the `lint` job) |
| `npm run docs:completeness-check` | Check that the in-app documentation is complete in English and German and covers every built-in block type; see "The in-app documentation" |
| `npm run docs:rules` | Regenerate the rule section of `docs/en/diagnostics.md` and `docs/de/diagnostics.md` from the core catalogue; see "Documentation of the core rules" |
| `npm run plugin:api` | Write the public-API snapshot (`api.snapshot.json`) of each built-in plugin; commit it with the change |
| `npm run plugin:versions` | Check the snapshots and versions against `BASE` (default `origin/master`), as the `plugin-versions` job does |
| `npm run official:check` / `official:api` | Check the official plugins (rules, API snapshot, pending version) / write their API snapshots; see "Official plugins" |
| `npm run official:test` | Unit, component and integration tests of the official plugins, with their own 100% coverage gate |
| `npm run official:test:installed` | Build the app with the official plugins through the image builder (replaces `build/`; `official:install` is this step alone), then run their multi-instance and end-to-end tests on it |
| `npm run cli -- lint <file>` | Lint one protocol with the core rules and print its diagnostics (`--json`, `--meeting-type <file.json>`); exit 1 on an error or critical diagnostic, 2 on a usage or read error. Generates the message modules first |
| `npm run changeset` | Add a changeset (a changelog entry) |
| `npm run release:preview` | Show the next versions (app and official plugins), their notes and the image tags (changes nothing) |

## Repository map

| Path | Contents |
| --- | --- |
| `src/routes/` | SvelteKit routes: app pages under `(app)/`, framed by the app shell (a page sets its `<title>` through `title` in its load data); `+error.svelte` for error pages and `src/error.html` as the static fallback; `(test)/` holds test-only routes (see "Testing") |
| `src/lib/server/` | Server-only code: configuration, logging, and later the database, auth, permissions, jobs, bus, outbox, storage, collaboration |
| `src/lib/time/` | Temporal (`temporal.ts`), `Date` conversions (`interop.ts`), time zones (`getTimezone()` in `timezone.ts`) and Valibot codecs (`valibot.ts`) |
| `plugins.config.ts` | The built-in plugins (their folders or npm package names); the build reads it through `src/lib/plugin-runtime/build/` (plugin folders, manifest validation, virtual modules) and `server/vite-plugins.ts` |
| `scripts/tingbok-build.ts`, `src/lib/plugin-runtime/builder.ts` | The image builder (`tingbok-build`, in the `builder` stage of the Dockerfile): it fetches, checks and builds `--plugin` specifiers into a scratch copy of the release; the pure parts (specifier rules, token handling, `plugins.local.ts` text) are in the module. `scripts/plugin-install-smoke.ts` is the `plugin:install-smoke` job; the fixture plugin is `tests/fixtures/builder/plugin-repo` |
| `plugins/` | The official plugins (`tingbok:`), one npm workspace per folder; not part of the default build. See "Official plugins" |
| `scripts/official-plugins.ts`, `scripts/official/` | The checks of the official plugins and their build through the image builder. `tests/fixtures/official-plugins/sample` stands in for one, so the pipeline is tested without them; `vitest.official.config.ts` and `playwright.official.config.ts` run their tests |
| `packages/plugin-sdk/src/tooling/` | Node-only helpers for the plugin build and `tingbok-plugin i18n` (`@tingbok/plugin-sdk/tooling`): the `tingbokPlugin` field, the programs of a plugin (`fetchBinaries`), the message prefix and `i18n.gen` |
| `src/lib/server/bus/` | The bus between instances: the `Bus` interface (`types.ts`), `createBus` and the instance's bus (`index.ts`), the PostgreSQL implementation (`postgres.ts`, the only file that may use `pg_notify` and `LISTEN`) and the `cached()` helper (`cache.ts`); import only from `index.ts` |
| `src/lib/server/outbox/` | The transactional outbox: `emit(tx, event)`, the handler registry (`outboxHandlers`), the dispatcher and delivery jobs, redelivery of dead deliveries (`core.ts` holds the logic with injected dependencies, `index.ts` the instance's functions) |
| `src/lib/server/permissions/` | The permission policy: core's permissions (`core.ts`), the registry with implications (`registry.ts`), the `Policy` (`policy.ts`: `can`, `filter`, `accessLevel`), the access-list cache (`type-access.ts`), `filterCondition` for list queries (`filter.ts`) and `requirePermission()` (`request.ts`) |
| `src/lib/server/db/` | Database code: the core schema (`schema/`, append-only index), relations, the pool (`index.ts`: `db()`), migrations at startup (`migrate.ts`), the schema range check (`schema-status.ts`), Temporal column types (`types.ts`), UUIDv7 (`columns.ts` `id()`, `uuid.ts`), instance settings and seeds (`seed/`) |
| `drizzle/` | Core migrations, one folder per migration (`migration.sql` and the generated `snapshot.json`) |
| `packages/plugin-sdk/` | The plugin SDK `@tingbok/plugin-sdk`, consumed as source: `/` exports the plugin types and helpers (`definePlugin`, `defineServer`, `defineClient`, manifest validation, hooks, contexts, SemVer helpers, the syntax contribution contract); `/client` exports `usePlugin` and `usePluginVersion` for plugin components; `/i18n` exports `Message` and the message reference types; `/log` exports the `Logger` type plugins get as `ctx.logger` (pino's logger matches it, so the SDK does not depend on pino); `/time` exports `Temporal` (native, or `temporal-polyfill`); `/ui` exports the core components and `cn`/`tv`; `/ui/theme.css` holds the design tokens (Tailwind CSS 4) |
| `src/app.css` | The app's styles: Tailwind with the SDK's tokens |
| `src/lib/remote/` | Remote functions (`*.remote.ts`) and their schemas (`*.schema.ts`), built with the wrappers in `src/lib/server/remote-functions.ts` (permission, transaction); typed errors with `raise()` from `src/lib/server/errors.ts`, their codes and messages in `src/lib/errors.ts` |
| `messages/` | Core's message catalogues (`en/<topic>.json`, `de/<topic>.json`; MessageFormat 2) |
| `src/lib/i18n/` | The message compiler (`compiler/`, including per-locale loading for client builds in `stage2.ts`), runtime, formatting functions, locale logic and the `Message` component; `generated/` is git-ignored output |
| `src/lib/components/` | Host-only shell components: the app shell (`AppShell`, `Navbar`, `Sidebar`), the app's frame around it (`AppFrame`, with the navigation, the user menu and the settings and administration sidebars from `nav.ts`), the language picker and the theme toggle |
| `src/env.ts` | Every environment variable with its format and default |
| `server/` | The Node entry (HTTP server and WebSocket upgrade) and the command-line entries (`config-check`, `migrate`, and `seed`, which is built into `.dev/` only) |
| `tests/` | `e2e/`, `integration/`, `multi-instance/`, `idp/`, `tooling/` and shared `helpers/` |
| `eslint/` | Project-specific ESLint rules |
| `tools/screenshots/` | The README screenshot tool: the manifest of pages (`manifest.ts`), the runner (`run.ts`), the WebP conversion and the check |
| `docs/` | Decisions (`decisions.md`), ADRs (`adr/`), runtime dependencies (`dependencies.md`), progress, the pages of the in-app documentation (`en/`, `de/`) and examples (`examples/`) |
| `deploy/` | Deployment examples: reverse proxies for Caddy, nginx, Traefik, Apache httpd and HAProxy (see `deploy/README.md`) |
| `.claude/` | Agent instructions: rules, skills, reviewer agents, settings and hooks |

## Conventions

The details live in `.claude/rules/`; the essentials:

- **Ask first** (`.claude/rules/ask-first.md`): open decisions, deviations from the design, contradicting facts and real ambiguities go to the project owner before any code. Answers are recorded in `docs/decisions.md`.
- **Code style:** tabs, double quotes, Prettier; `#lib/...` imports with file extensions; `db.query` first and no raw SQL without a `// raw-sql: <reason>` comment (`code-style.md`).
- **Remote functions** for client↔server calls, built with the wrappers (`remoteQuery`, `remoteCommand`, `remoteForm`), each with a Valibot schema, a permission check (or the reason it needs none), one transaction for writes, audit events and typed errors (`remote-functions.md`).
- **Temporal** for all dates and times; time zones only through `getTimezone()` (`temporal-and-timezones.md`).
- **No hard-coded UI text;** messages in MessageFormat 2, complete in English and German (`i18n.md`).
- **Stateless instances:** no process-local state that affects behaviour; limits, locks, schedules and caches live in PostgreSQL or on the bus (`stateless-instances.md`).
- **Atomic changes:** one transaction per operation, side effects through the outbox, no file data in the database (`db-atomicity-storage.md`).
- **Confidentiality:** internal protocol text only through `readProtocolText` (`confidentiality.md`); **permissions** only through `can`/`filter` (`permissions.md`).
- **UI:** compact, touch sizing only through `pointer-coarse:`, critical actions confirmed with `ConfirmDialog`, accessible (WCAG 2.2 AA), and the reading journeys work without JavaScript (`components.md`, `a11y.md`, `no-js.md`).
- **Dependencies:** `devDependencies` unless unbundleable; every runtime dependency is justified in `docs/dependencies.md` (`dependencies.md`).

## How to add …

| Change | Skill |
| --- | --- |
| A remote function | `.claude/skills/add-remote-function` |
| A component | `.claude/skills/add-component` |
| A plugin | `.claude/skills/add-plugin` |
| A block type in the document format | `.claude/skills/add-block-type` |
| A database migration | `.claude/skills/add-migration` |
| A message (UI text) | `.claude/skills/add-message` |
| A changelog entry | `.claude/skills/add-changeset` |
| Tests | `.claude/skills/write-tests`, `.claude/skills/multi-instance-test` |
| An architectural decision | `.claude/skills/write-adr` |

### The in-app documentation

The app shows the Markdown pages of `docs/en/` and `docs/de/` at `/docs`, with the guides of the running plugins (`docs/<locale>/` in the plugin's folder) under `/docs/plugins/<namespace>/<name>`. Everyone may read them, signed in or not. The code is in `src/lib/docs/`.

- **Both languages.** Every page exists in English and German, under the same file name, with the same headings in the same order. The front matter has `title`, `order` (the place in its group) and `audience` (`user`, `admin` or `developer`).
- **Anchors.** A heading has its English anchor in every language. In a file, link to the anchor that the target file's own heading has (`webhooks.md#ereignisse`), as on GitHub; the app translates it.
- **Generated parts.** A comment such as `<!-- generated:block-types -->` is replaced by Markdown made from the syntax registry (`src/lib/docs/generated.ts`): `block-types` and `task-statuses` in the cheat sheet, `plugin-rules` on the diagnostics page. A block type describes itself with `docs` in its syntax contribution.
- **Context help.** Links from the app to the documentation use a topic of `src/lib/docs/help.ts`; a test checks that its anchor exists.
- **The check.** `npm run docs:completeness-check` fails on a page missing in a language, headings that differ, a broken link, a missing required page, a built-in or official plugin without a guide, or a built-in block type without documentation.

### Documentation of the core rules

The core lint rules are documented on the diagnostics page of each locale (`docs/en/diagnostics.md`, `docs/de/diagnostics.md`), one heading per rule ID. The headings between the `rules:begin` and `rules:end` markers are generated from the core catalogue (`src/lib/syntax/rules.ts`), its messages and the quick-fix table: after adding or changing a core rule, run `npm run docs:rules` and commit the two pages. The unit test `src/lib/syntax/rule-docs.test.ts` fails while a committed page is stale, and when a rule lacks its heading in either locale. The prose around the generated section is written by hand. The rules of the running plugins follow in a generated part of the page.

A plugin outside this repository has its own guide, [`docs/en/plugin-development.md`](docs/en/plugin-development.md): the workspace next to a checkout of this repository, the `tingbok-plugin` command, testing and releases. Operators install such plugins as [`docs/en/installing-plugins.md`](docs/en/installing-plugins.md) describes.

### The plugin contract

Every part of the contract has a consumer: a slot, override, hook step or field that is typed in the SDK and that the host never uses looks usable and does nothing. `tests/tooling/plugin-surface.test.ts` compares the contract with the host's code. Its list `GAPS` names what is still open and the task that closes it; new parts of the contract come with their consumer, not with an entry there. The fixture plugin `tests/fixtures/plugins/example-surface` uses each extension point once and joins test builds, disabled.

A plugin offers a surface of its own as well: read and write exports, an event for each change, a veto before each important action, and slots on its pages (see the `add-plugin` skill).

## Official plugins

An official plugin (`tingbok:<name>`) has the quality standards of a built-in one, but is not compiled in: operators install it like a third-party plugin. It lives in `plugins/<name>/` and is never listed in `plugins.config.ts`. **Neither the app nor the image builder has a special case for it.** What a plugin needs from the host is a public, additive change of the SDK, listed in the pull request.

`npm run official:check` enforces the shape of the folder:

- The id is `tingbok:<name>` and the package `@tingbok/plugin-<name>`, with `"private": true`. It is an npm workspace of this repository, picked up by its folder.
- It has a `package-lock.json` of its own, because the builder installs the folder by itself. Write it with `npm install --package-lock-only --workspaces=false` in the folder. The root lockfile changes too (`npm install`).
- A program it needs and cannot bundle is named in `tingbokPlugin.binaries`, with address and digest for `linux-x64` and `linux-arm64`, and in `docs/dependencies.md` (ADR 0092).
- Packages it bundles are `devDependencies`. The SDK, and every package the SDK takes from the host (such as `valibot`), is an **optional peer dependency**, so that no second copy is installed.
- Its shipped code imports only the public SDK, its own files and its declared packages. Tests may use the repository's helpers.
- Its version is the same in `package.json`, the manifest and the lockfile. Only the release step changes it: a new plugin starts at `0.0.0`, and its first changeset (minor) releases `0.1.0`.
- `api.snapshot.json` is current (`npm run official:api`), and the pending changesets raise the version far enough for what changed in the API since the plugin's last release.

Its tests lie in the plugin's folder: `*.test.ts`, `*.svelte.test.ts` and `*.integration.test.ts` next to the code, `tests/multi-instance/` and `tests/e2e/`. They do not count toward the app's coverage; `npm run official:test` has a 100% gate of its own. The multi-instance and end-to-end tests run on a build made as an operator makes it: `npm run official:test:installed` puts the plugins into a scratch git repository with their release tags and lets `tingbok-build` install them from there.

For development with hot reload, list the plugin in your git-ignored `plugins.local.ts`: `export default [{ path: "plugins/<name>" }];`. Each plugin needs a guide in English and German (`docs/<locale>/<name>.md`), which `docs:completeness-check` requires.

## Testing

Coverage of `src/` and `packages/*/src/` must stay at **100%** (statements, branches, functions, lines), merged over the unit, component and integration layers. Exclusions and inline ignore hints need an entry with a reason in `COVERAGE_EXCEPTIONS.md`.

| Layer | Files | Use it for |
| --- | --- | --- |
| Unit | `*.test.ts` next to the code | Pure logic: the document format, recurrence, time zones, permissions, utilities |
| Component | `*.svelte.test.ts` | Every component in Chromium: rendering, variants, keyboard, focus, both pointer modes, axe |
| Integration | `*.integration.test.ts`, `tests/integration/` | Anything touching PostgreSQL 19: queries, transactions, jobs, remote functions |
| Multi-instance | `tests/multi-instance/` | Shared state across instances: rate limits, jobs, caches, collaboration, publishing. Runs processes of the app build (`npm run test:multi-instance` builds first) |
| End-to-end | `tests/e2e/` | User journeys in Playwright; `@smoke` also runs in Firefox and WebKit, `@no-js` also without JavaScript |
| Plugin matrix | `tests/matrix/` (`npm run test:plugin-matrix`) | A smoke journey through two instances for each plugin configuration (all built-ins, only core, each built-in alone with its required plugins, and the with/without variants): the plugins that are enabled, their pages and their navigation. Its configurations are in `tests/matrix/configurations.ts`; a built-in plugin missing from them fails `tests/tooling/plugin-matrix.test.ts`. Runs in its own server, so it is not part of the end-to-end suite |
| Visual | `tests/e2e/visual.test.ts` | Screenshots of every gallery example, compared with the baselines in `tests/e2e/__screenshots__/`; catches styling regressions, not a coverage metric |
| Load | `tests/load/` | The time budgets on several app instances: ten people typing in a document of 200 kB on three instances, where a keystroke reaches the other instances in under 300 ms (95th percentile). Prints the latencies, the bus heartbeat and the use of the notification queue. Run on request (`npm run test:load`) and nightly; not in `verify` or the coverage |
| Identity provider | `tests/idp/` | The groups snapshot against a real identity provider in a container (Keycloak: group mapper, signatures, refresh-token rotation, revocation). Run on request and nightly; not in `verify` or the coverage |
| Fuzz (unit project) | `tests/collab/` | The visual↔source bridge converges under random visual and source edits, undo and redo, with delayed, duplicated and reordered delivery: 500 seeds in `npm test`, 10 000 nightly (`npm run test:fuzz`). A failing seed is replayed with `FUZZ_SEED=<seed>`. |
| Tooling | `tests/tooling/` | The lint and format setup, CI and documentation consistency |

Helpers in `tests/helpers/`:

- `useTestDatabase()` gives each test file its own scratch database. Without `DB_NAME`, a Testcontainers `postgres:19` is started (Docker needed). With `DB_NAME` set, the `DB_*` variables point at a server whose user may create databases.
- `configFor(database, extra?)` (`tests/helpers/db.ts`) turns a scratch database into the app's configuration; `useTestRole(database)` creates a throwaway login (the test server's user then also needs `CREATEROLE`). Migrate a scratch database with `migrateDatabase(config.db)` before using the schema.
- `reservePort()` (`tests/helpers/ports.ts`) gives a port for a server that a test starts in another process. No other test file gets it while yours runs; a port from `listen(0)` can be taken before the server listens on it.
- Temporary files: make folders with `mkdtemp` under `os.tmpdir()` as usual. Each Vitest run has a temporary folder of its own (`tests/helpers/run-folder.ts`), which programs started by the tests use too, and deletes it when it ends, also after a failure or Ctrl+C. A new project in a Vitest configuration lists the file in its `globalSetup`.
- `FakeClock` for deterministic time (from `@tingbok/plugin-sdk/testing`, re-exported here).
- The plugin testkit (`@tingbok/plugin-sdk/testing`): `createTestHost` runs plugins with the app's own runtime over a real database, and `conformanceChecks` gives a plugin the checks every plugin passes. Its test-only sample plugins are in `tests/fixtures/plugins/`.
- `tests/helpers/permissions.ts` builds access lists, snapshots, actors and resources for policy tests.
- `callRemote` and `submitForm` (`tests/helpers/remote-functions.ts`) call a remote function as SvelteKit would (validation, permission, transaction, typed errors) with the request's locals and an optional test database; mock `$app/server` with `tests/helpers/app-server.ts`.
- `expectNoAxeViolations` (components) and the `expectAccessible` e2e fixture. Without JavaScript the fixture checks the open page as it is, the text of `<noscript>` included.
- `expectTargetSizes(page, "fine" | "coarse")` and `emulatePointer` (`tests/helpers/target-size.ts`) measure the size of every control and link of a page with a mouse or a touch screen.
- The `gotoHydrated(url)` e2e fixture opens a page and waits until its JavaScript has taken over (the root layout sets `data-hydrated` on `<html>`). Use it before clicks or keys that need JavaScript.
- `setPointer` / `forEachPointer` for mouse and touch sizing.
- `upsertMockUser` creates a user with any name, email, groups and claims at the mock OIDC provider.
- The `loginAs(user)` e2e fixture creates that user at the mock provider and signs the page in through the real sign-in (`/login`, the provider's login page, the callback). It caches the session cookies per user, so later calls in the same worker skip the round trip. `signInAs(page, email)` (`tests/helpers/login.ts`) walks the same path from the current page, for tests about signing in itself.
- Every e2e test sends its own `X-Forwarded-For` client address (the server trusts it through `ADDRESS_HEADER`), so tests running in parallel never share the sign-in rate limit.

### Mock OIDC provider

`tools/mock-oidc` is an OpenID Connect provider for development and tests only, so nobody needs a real identity provider locally. `npm run dev` starts it on port 4010 (or reuses one already running there); `MOCK_OIDC=0` turns that off. `npm run mock-oidc` runs it on its own, and `docker-compose.dev.yml` has it as the `mock-oidc` service (the other compose files behind `--profile mock-oidc`). The e2e tests start it beside the app.

- It offers discovery, JWKS, `/authorize` with PKCE, `/token` (including refresh), `/userinfo` with the user's current claims, and end-session. Access and ID tokens are JWTs with the same claims, nested claims included.
- Its login page offers the seeded users from `tools/mock-oidc/users.json` and a form for any name, email, groups and extra claims. It works without JavaScript.
- The control API under `/__mock/` creates or changes users (`PUT /__mock/users/<id>`), revokes their tokens, simulates an outage (`PUT /__mock/outage` with `{"status": 503}`, or `null` to end it: `/token` and `/userinfo` then answer with that status), resets the state and reports it, including the number of refresh grants per user. Changed groups appear at the next refresh. A revoked user's next refresh fails with `invalid_grant`.
- `MOCK_OIDC_*` variables configure it: port, host, issuer, client id and secret, groups claim, refresh-token rotation with reuse detection (`MOCK_OIDC_ROTATE_REFRESH=1`), auto-login and the users file. The signing key is generated into the git-ignored `.dev/` directory.
- It refuses to run with `NODE_ENV=production`, and CI checks that neither the app build nor the image contains it (`scripts/check-no-mock.ts`).

### Test-only routes

Pages and remote functions that only tests need live under `src/routes/(test)/`. They exist in development and in builds made with `TINGBOK_TEST_ROUTES=1`, which `npm run test:e2e` and CI's `build:app` set. In every other build, the Docker image included, they answer 404 and their code is folded away: put their logic behind `__TEST_ROUTES__` (for example `__TEST_ROUTES__ ? impl(input) : error(404)`) and mark it with the string `tingbok-test-route`, which `scripts/check-no-test-routes.ts` looks for in the image. They are excluded from coverage. The component gallery at `/dev/components` is one of them: it lists every `*.example.svelte` beside the SDK's components and the shell components. The same builds also compile a French test-only message source (`tests/fixtures/i18n/sources/fr`), which the e2e tests of per-locale message loading use.

### Accessibility sweep

`tests/e2e/sweep.test.ts` opens every page of the app and of the built-in plugins in English and German and runs axe in light and dark, on a desktop, on a phone and with the phone menu open, and checks the target sizes for both pointers. Pages that work without JavaScript run in the `no-js` project as well. **A new page needs an entry in `tests/e2e/sweep-routes.ts`**: its address, what it needs to exist (`prepare`) and whether it works without JavaScript. `tests/tooling/sweep-routes.test.ts` fails while a page is missing.

### Component gallery and visual check

`/dev/components` (development and e2e builds only) renders every gallery example. The e2e tests run axe on it in light and dark, English and German, and the visual project compares a screenshot of each example with its baseline. Screenshots depend on the system fonts, so the baselines come from CI's Playwright image: `npm run test:visual` builds the app and runs them with the browser in that image (`npm run verify` runs it too). After a deliberate visual change, refresh the baselines with `npm run test:visual -- --update-snapshots` and commit the changed images under `tests/e2e/__screenshots__/`.

The end-to-end tests start the production build through `tests/e2e/server.ts`, which gives it a database of its own: a scratch database on the server named by `DB_*` when `DB_NAME` is set (CI), otherwise a Testcontainers `postgres:19` (Docker needed). The app migrates it at startup.

Tests are deterministic: inject the clock, seed randomness, never use the network. In one Vitest run the component layer runs first and the other layers after it: starting a Docker container (Testcontainers) adds a network interface, and Chromium then cancels the requests it has in flight, so a container must never start while browser tests load. CI relies on this order; locally the browsers are shielded as well (see "Test browsers"). Write tests first for logic-heavy code. E2E and multi-instance tests are required per journey but do not count toward coverage.

### Test browsers

Outside CI, the component, end-to-end, plugin matrix and visual tests run their browsers in a container of CI's Playwright image (`tests/helpers/isolated-browser.ts`; Docker needed). The app and the test runner stay on your machine, and the browsers reach every `localhost` port through Playwright's connection.

The reason is the network: when any container or Docker network on the machine starts or stops, also one of another project, Chromium fails the requests that still wait for a connection (`ERR_NETWORK_CHANGED`), and a page misses some of its modules. The network inside the browsers' container does not change.

- The container starts with the test run and ends with it, also when the run is killed. The first run downloads the image.
- `TINGBOK_LOCAL_BROWSER=1` uses the browsers installed on your machine instead (`npx playwright install chromium firefox webkit`), for example to watch a test: `TINGBOK_LOCAL_BROWSER=1 npx playwright test --headed`. The visual tests ignore it, because their baselines need the image's fonts.
- `download.path()` does not work with a browser in a container. Use `download.saveAs(testInfo.outputPath("name"))` or `download.createReadStream()`.

## Screenshots

The README's quick tour shows the important pages. `npm run screenshots` builds the app and the seed, creates a scratch database `tingbok_screenshots` on the development database server (`docker compose -f docker-compose.dev.yml up -d`; your development data is not touched), fills it with the demo seed (`src/lib/server/db/seed/demo.ts`: invented meeting types and protocols, no real data), starts the mock sign-in provider and the app, signs in as the seeded administrator and writes `docs/screenshots/<id>.webp` for every page of `tools/screenshots/manifest.ts` (`--page <id>` refreshes one). Everything it started is stopped and the scratch database dropped afterwards.

Each page has a fixed theme (light or dark) and viewport (phone, 390 px; desktop, 1280 px) in the manifest, so every run gives the same combinations; a page may be cropped to its top (`cropHeight`) or reduced to one component (`selector`, framed by 24 px of the page background). The README holds the pictures' descriptions (their alt text), not the folder. Add a page to the manifest and the README together, and regenerate the images in the same pull request whenever an important page changes. `npm run docs:screenshots-check` fails in CI when a manifest page has no image or the README names a missing file.

## Commits, branches and pull requests

- Work happens in **one branch and one pull request per task**, branched from the current `master` and named `p<phase>-<n>-<short-slug>` (for example `p2-3-session-cookies`).
- **Commit in small logical steps:** one coherent change per commit, each with its tests, each message starting with the task ID (`P2-3: add the session cookie options`). Never one mixed commit for unrelated changes.
- Docs, the changeset and README screenshots travel in the same pull request as the change that needs them.
- Open the pull request against `master` with a title `P<phase>-<n>: <summary>` and a description of what changed, how it was tested, and its changeset (or the `no-changeset` label).
- Merge with a **merge commit** once every required check passes (squash and rebase merges are disabled, so the logical commits survive). Never push to `master` directly.

## Decisions and ADRs

Every decision of the project owner that others must know is recorded in `docs/decisions.md` as one line: the date, the decision and the facts that constrain other work. Task order and implementation details are not recorded. Open questions, with their options and the work they block, are in `docs/open-questions.md`. Architectural decisions also get a full ADR in `docs/adr/` (template `docs/adr/0000-template.md`), written so that it can be understood on its own. ADRs are never deleted; a replaced one is marked superseded.

## Releases

Releases are cut only by the project owner. Versions follow semantic versioning; the root `package.json` `version` is the app's version. Each official plugin has a version of its own.

### Changesets and the changelog

Every pull request that changes something users or admins notice adds a changeset with `npm run changeset` (see `.claude/skills/add-changeset`): the bump (major for breaking changes or when an admin must act, minor for features, patch for fixes) and a short English text for users and admins. A breaking or operator-relevant change adds a paragraph starting with `Upgrade:`. Pull requests that nobody outside development notices carry the `no-changeset` label instead; the `changeset-check` job requires one or the other.

A changeset names what it releases: `"tingbok"` for the app, `"@tingbok/plugin-<name>"` for an official plugin. A change to both needs an entry for each, preferably in two files with their own text. A pull request that changes an official plugin's folder needs a changeset for that plugin.

When a release is made, the pending changesets become the new version and a section of `CHANGELOG.md`: upgrade notes first, then Major, Minor and Patch changes. That section is also the GitHub Release notes. An official plugin's changesets go to the `CHANGELOG.md` in its folder. Every `CHANGELOG.md` is generated; never edit one by hand. There is no changelog page in the app.

`npm run release:preview` prints the next versions, their notes and the image tags without changing anything.

### Cutting a release

- **Release pull request (default).** On every push to `master`, `release:pr` opens or updates a pull request "Release vX.Y.Z" with the version bump and the changelog. It also covers the official plugins that have pending changesets, and its title names every version. Merging it is the release of all of them: `release:tag` pushes the tag `vX.Y.Z` when the app's version changed, and a tag `plugins/<name>/vX.Y.Z` for each changed plugin. The tag run of CI tests, builds, scans and publishes the app. Only the owner merges it.
- **One click.** Actions → Release → Run workflow, with `flow` = `cut`. It versions, commits `chore(release): vX.Y.Z` to `master`, tags and pushes. `bump_override` raises the app's bump to at least the chosen level (for a release without changesets, for example). `dry_run` is on by default and only prints the version, the notes and the tags; switch it off to release.
- **Preview the Release pull request:** Run workflow with `flow` = `pr` (always a dry run).

Both flows share the concurrency group `release`, so they never overlap. Rerunning them is safe: an existing tag is skipped, and `release:publish` only adds what is missing.

### What a release publishes

The tag run of `ci.yml` (`release:publish`) checks that the tag matches `package.json`, takes the notes from `CHANGELOG.md` (and fails when the version has no section), and then:

- tags the scanned image `ghcr.io/aarondoet/tingbok` as `X.Y.Z`, `X.Y`, `X` and `latest`. `X.Y.Z` is immutable: the job fails if it already exists with a different digest;
- creates or updates the GitHub Release `vX.Y.Z` with those notes and attaches the SBOM (`sbom.cdx.json`).

The tag of an official plugin runs `release-plugin.yml` (job `release:plugin`) instead. It checks that the tag names the plugin's version, takes the notes from the plugin's `CHANGELOG.md`, builds the app with the plugin from that very tag, and creates or updates the GitHub Release, which never becomes the repository's "latest". There is no package: operators build from the tag.

Every push to `master` also publishes `edge` and `sha-<short>`; every other build publishes `sha-<short>`. Pull requests only build and scan.

### Repository setup

These settings are made once, by an admin:

1. **`RELEASE_TOKEN`.** Pushes, tags and pull requests made with the workflow's built-in token start no further workflows, so the release flows use a personal access token. Create a fine-grained token (GitHub → Settings → Developer settings → Fine-grained tokens) for this repository only, with the permissions *Contents: read and write* and *Pull requests: read and write*, owned by a repository admin (the rulesets let admins push the release commit and tags). Save it as the Actions secret `RELEASE_TOKEN` (repository Settings → Secrets and variables → Actions). Without it, `release:pr` and `release:tag` skip with a notice and `release:cut` works only as a dry run. Renew it before it expires.
2. **Rulesets.** `.github/rulesets/master.json` protects `master` (see "Continuous integration" below). `.github/rulesets/tags.json` protects the `v*` tags and the plugins' `plugins/*/v*` tags: only admins (and so `RELEASE_TOKEN`) may create, move or delete them. Create or update them with `gh api` as shown below.
3. **Container package.** After the first push, open the package `tingbok` (GitHub profile → Packages) → Package settings: link it to this repository, give the repository's Actions *write* access, make sure no other repository has write access, and set its visibility to public. GHCR has no protected tags; the immutability check in `release:publish` guards `X.Y.Z`.
4. **Labels.** The `no-changeset` label must exist.
5. **Runners.** The workflows use GitHub-hosted `ubuntu-latest` runners; images are built for `linux/amd64` with Buildx.

## Definition of Done

A change is done when all of these hold:

1. The behaviour is implemented as designed; every deviation or open decision was asked about and recorded.
2. Tests at the right layers; coverage stays at 100%; no new exclusion without a reason; multi-instance tests for anything touching shared state.
3. UI: keyboard operable, axe-clean in light and dark, messages complete in English and German, critical actions behind `ConfirmDialog`, compact with touch sizing only through `pointer-coarse:`, and the no-JavaScript journeys still work.
4. Permissions checked on the server; audit entries and outbox or webhook events where needed; changes atomic; no process-local state.
5. User docs (`docs/`), the README where relevant, and `CONTRIBUTE.md` or the skills when a convention changed are updated. A changeset for user-visible changes. README screenshots regenerated when an important page changed. Work committed in logical steps.
6. `npm run verify` passes; dependency placement follows the rules.

## Things not to do

- No `Date`, `moment` or `dayjs` (use Temporal); no `process.env` outside the config module.
- No hard-coded UI strings.
- No in-memory shared state: no in-process rate limiters, sessions, queues, schedulers, timers or mutexes for business logic.
- No multi-step write outside a transaction; no external effect outside the outbox.
- No file data in the database.
- No plugin code reading tables it does not own.
- No `db.select()` where `db.query` works, and no raw `sql` without a `// raw-sql:` reason.
- No large paddings or margins, and no touch sizing outside `pointer-coarse:`.
- No login, reading or download path that needs JavaScript.
- No `tailwind-merge`.
- No remote function without a Valibot schema, and none without a permission check unless it states why it needs none.
- No critical action without a confirmation dialog.
- No mixed-purpose commits.
- No package in `dependencies` without a reason in `docs/dependencies.md`.

## Continuous integration

GitHub Actions runs `.github/workflows/ci.yml` on every pull request (also when its labels change), on every push to `master` and on every pushed `v*` tag. Every job only reads the repository unless it states otherwise. The job names are fixed, because the branch ruleset refers to them.

| Stage | Job | What it does |
| --- | --- | --- |
| prepare | `install` | `npm ci`, cached in `node_modules` under a key from `package-lock.json` and `.node-version`. Every other job restores this cache. |
| check | `lint` | ESLint (including the banned-API rules), the Prettier format check and the tooling tests. |
| check | `typecheck` | `svelte-check` over the whole project. |
| check | `i18n-check` | Message completeness in English and German. |
| check | `docs:completeness-check` | Every documentation page in English and German, with the same headings and working links, and documentation for every built-in block type. |
| test | `test:unit` | Vitest unit tests. |
| test | `test:component` | Vitest component tests in Chromium. |
| test | `test:integration` | Vitest integration tests against a `postgres:19` service container. |
| test | `test:multi-instance` | Tests with several app instances (the `app-build` artifact) on one database: a `postgres:19` that the tests start themselves, because several instances need more connections than PostgreSQL's default of 100. |
| test | `test:e2e` | Playwright in the Playwright image, against the production build from `build:app`: Chromium, the smoke journeys in Firefox and WebKit, the no-JavaScript journeys and the visual check of the component gallery. |
| test | `coverage:gate` | Runs the unit, component and integration layers in one Vitest run (like `npm test`) and fails below 100% of their combined coverage. Merging the layer jobs' reports would miscount Svelte components, whose server and browser builds map some statements differently. It uploads the Cobertura and JUnit reports as the `coverage` artifact and writes a summary table to the job summary. |
| check | `changeset-check` | Pull requests only: a new changeset, or the `no-changeset` label. A changed official plugin needs a changeset that names it. |
| check | `plugin-versions` | Pull requests only: the public-API snapshots of the built-in plugins match their code, and their versions follow the base commit (`npm run plugin:api` writes the snapshots). |
| test | `official-plugins` | The official plugins and the fixture that stands in for one: `official:check` and `official:test` (100% coverage), against a `postgres:19` service container. |
| test | `official-plugins:installed` | `official:test:installed`: builds the app with them through the image builder and runs their multi-instance and end-to-end tests. |
| build | `build:app` | `npm run build`, uploaded as the `app-build` artifact. Fails when it contains an official plugin. Then `npm run size` checks the bundle budget on a build without test-only routes. |
| build | `build:image` | The Docker image (Buildx, default target). Pull requests: build only, handed on as an artifact. Pushes: pushed to GHCR as `sha-<short>`, plus `edge` from `master`. Needs `packages: write`. |
| verify-image | `scan:image` | Trivy scan of the built image; fails on HIGH or CRITICAL vulnerabilities that have a fix, and when the image contains test-only code or an official plugin. |
| verify-image | `sbom` | CycloneDX SBOM of the built image, kept as the `sbom` artifact. |
| release | `release:publish` | Tags `v*` only: see "Releases". Not a required check. |

The workflow `idp-keycloak.yml` runs `test:idp-keycloak` nightly and on demand ("Run workflow"). It is not a required check: a new Keycloak release must not block pull requests, so a failure there is fixed in its own pull request.

The workflow `timing-nightly.yml` runs the time budgets nightly and on demand, each alone on a runner: `test:timing` (a 20-page PDF in under 5 s) and `test:load`. It is not a required check, because a shared runner can be slow.

The workflow `fuzz-nightly.yml` runs `test:fuzz` (10 000 seeded runs of the bridge) nightly and on demand. It is not a required check: a seed that fails is fixed in its own pull request.

### Branch ruleset

`master` is protected by a repository ruleset defined in `.github/rulesets/master.json`:

- Changes reach `master` only through a pull request, and the pull request is merged with a merge commit (squash and rebase are disabled).
- Every job listed above must pass before a pull request can be merged.
- `master` cannot be deleted or force-pushed.
- Repository admins can bypass the ruleset. The release workflow needs this to push its release commit with the `RELEASE_TOKEN` of an admin. Never use the bypass to merge a pull request with failing checks.

To create the rulesets (for example in a fork), or to update one after a change to its file:

```sh
# create
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/master.json
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/tags.json
# update: look up the id first ("master" or "release tags")
gh api repos/{owner}/{repo}/rulesets --jq '.[] | select(.name == "master") | .id'
gh api -X PUT repos/{owner}/{repo}/rulesets/<id> --input .github/rulesets/master.json
```

`.github/workflows/release.yml` holds the release jobs `release:pr`, `release:tag` and `release:cut` (see "Releases"), and `.github/workflows/release-plugin.yml` the job `release:plugin`; they are not required checks.

When a job is added, renamed or removed, update `ci.yml`, the ruleset file and the table above in the same pull request, then apply the ruleset after the merge.
