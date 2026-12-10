# Progress

The state of every task. A task is done when its pull request is merged, its acceptance criteria hold and the Definition of Done in `CONTRIBUTE.md` is met. *Blocked* means waiting for an answer from the project owner (see `docs/open-questions.md`); "blocked on Qn until asked" marks tasks whose open question is asked when the task is reached.

## Phase 0: foundations, stack verification, release skeleton

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P0-0 | Decision round for the early open questions | ✅ done |  |
| P0-1 | Repository, package.json, formatting and the banned-API lint rules | ✅ done |  |
| P0-2 | Stack verification (ADR 0001) | ✅ done | The claim re-fetch is also verified against the mock OIDC provider (P0-10). |
| P0-3 | SvelteKit 3 scaffold, custom server entry, /healthz | ✅ done |  |
| P0-4 | Test infrastructure: Vitest layers, 100% coverage gate, Playwright, fixtures | ✅ done | The fake printer, mail and Radicale fixtures are stubs until their plugins; loginAs arrives with the app's sign-in (P2-2, decided). |
| P0-5 | GitHub Actions CI and the master ruleset | ✅ done |  |
| P0-6 | Configuration module, Docker image, compose files | ✅ done | The mock-oidc compose service was added with P0-10 (decided). |
| P0-7 | README draft, CONTRIBUTE.md, the .claude folder | ✅ done | Proving the add-remote-function skill end to end (a passing, covered function) waits for the remote-function infrastructure (P2-5), as agreed. |
| P0-8 | Progress, open questions, ADR template, ADRs for D1–D19 | ✅ done |  |
| P0-9 | Changelog and release skeleton | ✅ done | Verified by dry runs only; no real test releases (decided). |
| P0-10 | Mock OIDC provider | ✅ done | loginAs, the app-level sign-in check and the OIDC defaults in .env.development move to P2-2 (decided). |

## Phase 1: design system, shell, i18n, time

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P1-1 | Time layer: Temporal accessor, getTimezone, codecs, transport, column types | ✅ done | Test-only routes (build flag `TINGBOK_TEST_ROUTES`) were added for the remote-function round trip (decided). |
| P1-2 | i18n compiler and runtime (core) | ✅ done | The signed-in parts of the locale strategy move to P2-2/P2-15; the language picker gets its permission check in P2-5 (decided). |
| P1-10 | i18n per-locale loading | ✅ done | A French test-only source in e2e builds; switching the language loads the page anew (decided). |
| P1-3 | Theme without flash of unstyled content | ✅ done |  |
| P1-4 | Primitives (batch A) | ✅ done |  |
| P1-5 | Controls (batch B) | ✅ done |  |
| P1-6 | Overlays and feedback (batch C) | ✅ done |  |
| P1-7 | Layout (batch D) | ✅ done | Pickers are a text field in the locale's format with a calendar or time list; `:date` takes field options; DataTable sorts by links and selects with form checkboxes; the shell collapses into a `<details>` menu on small screens (decided). |
| P1-8 | Component gallery | ✅ done | Lists the `*.example.svelte` files of the SDK and of the shell parts (not `AppShell`); visual baselines come from CI's Playwright image through `npm run test:visual`; absence from production builds proven by the image check (decided). |
| P1-9 | App shell, error pages, skip links, landmarks | ✅ done | App pages live in the `(app)` route group; error pages render the frame themselves; test-only pages stay bare. Navigation has only "Home" for now; titles come from load data; `NoScriptNotice` is in the SDK; a static bilingual `src/error.html` (decided). |
| P1-11 | UI polish | ✅ done | Added 2026-12-05 (decided): outside and backdrop clicks close the shell menu and dialogs; reworked pickers with native inputs without JavaScript; an icon theme toggle; pointer cursor, a bit more spacing and a maximum content width. |

## Phase 2: data, auth, permissions, audit, multi-instance infrastructure

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P2-1 | Database foundation and migrate command | ✅ done | Every instance migrates at startup under an advisory lock (no `MIGRATE_ON_START`); optional separate migrator login; schema range from migration counts plus `schema_version.compatible_from`; `/readyz` with database and schema checks; seeds only in development (decided, ADR 0022). |
| P2-2 | better-auth with OIDC | ✅ done | Sign-in only through the OIDC provider (`genericOAuth`); the credential endpoints answer 404. Sessions and the sign-in rate limit live in PostgreSQL (multi-instance tested). The auth secret is derived from `SETTINGS_ENCRYPTION_KEY`; the client address comes from adapter-node (`ADDRESS_HEADER`, `XFF_DEPTH`); `auth.login` is a typed seam until the hook system; sign-out ends the app session only; `requireUser()` guards remote functions until the permission layer; the multi-instance harness is minimal (all decided). Also delivers the loginAs fixture, the OIDC defaults in .env.development and the saved-language e2e check. |
| P2-3 | Groups snapshot and refresh | ✅ done | The app refreshes the tokens itself (better-auth hides `invalid_grant`), claimed by a lease on `user_group_sync` with a retry pause after failures; no connection is held and no transaction is open during the provider call (ADR 0023). The profile follows the provider at sign-in and at each refresh; an ended session says whether the provider rejected it or could not be reached. The groups are in `event.locals.user.groups`; a revoked or expired snapshot ends all of the user's sessions and leads to the sign-in page; the no-groups page shows once after sign-in; the user and group events are typed seams that log until the outbox exists; `user.deleted` has no caller yet; server requests go through `#lib/server/http/fetch.ts` (all decided). The Keycloak check runs nightly and on demand, not as a required check (decided). |
| P2-4 | Policy seam and permission registry | ✅ done | A minimal `meeting_type` table (`id`, `anonymous_read`) holds the access lists until the protocol tables; the access-list cache is invalidated by hand with a 30-second safety TTL until the bus; anonymous list queries get a `published` filter kind; the system actor passes every check; a token's level is capped by its scopes; permissions carry message labels (all decided). The `permission.check` hook denies nothing until the hooks engine. |
| P2-5 | Remote-function infrastructure | ✅ done | Wrappers `remoteQuery`/`remoteCommand`/`remoteForm` (permission, transaction) and typed errors thrown as `App.Error` with a code and a localised message; tested by running each definition (`tests/helpers/remote-functions.ts`). The example is a real sessions page (`/account/sessions`: every session, sign out everywhere else) with `core:session.manage`; the language picker checks `core:locale.choose` with the new `{ anyone: true }` rule; `requireUser()` is folded into the wrappers (all decided). The add-remote-function skill was checked and corrected. |
| P2-6 | Audit log | ✅ done | Q8: a configurable retention (`AUDIT_RETENTION_DAYS`), off by default, and the purge command; the daily purge job comes with P2-8. Only the purge login (`DB_AUDIT_PURGE_USER`, else the migrating login) may delete, enforced by a trigger as well as grants; database triggers keep the chain (with a new `seq` column) and write the sign-in entry with the session; `verify()` starts at the anchor the last purge recorded; failed sign-ins are every provider callback without a session; access-list changes get a helper that the meeting type admin calls (all decided, ADR 0024). The `session.ended-others` seam is now an audit entry. |
| P2-7 | Permissions overview | ✅ done | The overview at `/admin/permissions` is gated by the new `core:permission.read`; each permission declares the files that check it (`uses`), and a unit test keeps those lists true. The audit viewer at `/admin/audit` has filters, a drawer, the CSV download (not itself audited) and the chain check. Until P3 and P6-3, plugin rows come from a test-only fixture and access-list changes from the test-only seed form at `/test/audit` (all decided in P2-7, `docs/decisions.md`). |
| P2-8 | Jobs | ✅ done | pg-boss 12 behind a `Jobs` interface (ADR 0025): transactional enqueue, keyed jobs, retries with backoff, dead letters, cron once across instances, `WORKER_ONLY`/`WORKER_DISABLED`, `/readyz` jobs check, drain on `SIGTERM`. The queue is installed by the migrating login and the app login gets DML on the `pgboss` schema (decided 2026-12-05). The daily audit purge runs at 03:30 in the instance zone when `AUDIT_RETENTION_DAYS` is set (decided 2026-12-05). Two workers on one queue are checked in one process; the cross-instance cron check belongs to the multi-instance S-tests of P2-14. |
| P2-16 | Background group refresh | ✅ done | Added 2026-12-03 (decided): every signed-in user's groups are refreshed every `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` (default 14400), idle or not. Implementation: a sweep job ticks every minute and starts a run once per interval (compare-and-set on an instance setting, so one run for all instances), enqueueing one keyed job per user with an unexpired session; each job runs the existing refresh. Two choices made while implementing, to confirm with the owner: the first tick only starts the clock, so the first run comes one interval after the first start; the mechanism is a per-minute cron plus the stored last-run time, not a cron expression derived from the interval. Verified by integration tests, two instances on the cron, and the Keycloak check. |
| P2-9 | Stored files | ✅ done | ADR 0026 and decisions recorded 2026-12-05 (decided): `STORAGE_*` names, `@aws-sdk/client-s3` v3 with the presigner (dev dependencies, bundled), signed links made with HMAC from a key derived from `SETTINGS_ENCRYPTION_KEY`, 1 h pending and 24 h orphan grace, no owner column, the helper takes an upload policy from the caller, adobe/s3mock as the S3 test server, library only (the link route is deferred to P4-13/P6-6). Cleanup jobs `storage:cleanup/pending`, `storage:cleanup/deleting` and `storage:cleanup/orphans` run from the job queue. The S3 tests run against adobe/s3mock, which does not check request signatures. The storage readiness check belongs to P2-10. The cross-instance test of the cleanup jobs is deferred to P2-14 (decided 2026-12-05). |
| P2-10 | Observability: logger, /readyz, /metrics | ✅ done | The pino logger, `LOG_LEVEL` and the SDK's `Logger` type came first (decided 2026-12-02). Request IDs (`X-Request-Id`), the instance name on every line (`INSTANCE_ID`), redaction, the storage check in `/readyz` and the token-protected `/metrics` (`METRICS_TOKEN`) follow ADR 0027 (decided 2026-12-05). The bus checks and the bus series of `/readyz` and `/metrics` are deferred to P2-11, which adds them to the same route (decided 2026-12-05). |
| P2-11 | Bus | ✅ done | The `Bus` interface with the PostgreSQL LISTEN/NOTIFY implementation, the `cached()` helper and the lint rules that keep the transport inside `src/lib/server/bus/` (ADR 0029). `invalidateTypeAccess(tx)` now publishes through the bus and the access-list cache listens to it (decided in P2-4). `/readyz` and `/metrics` report the bus, as deferred from P2-10. Verified by integration tests (a rolled-back message is never delivered, `ignoreOwn`, the payload limit, a terminated connection and a silently dead one both recover and resync) and a two-instance test of cache invalidation. |
| P2-12 | Outbox | ✅ done | `event_outbox` and `outbox_delivery`, `emit(tx, event)`, the dispatcher job (claims with `SKIP LOCKED`, one keyed delivery job per handler, a minute schedule as a safety net), per-handler retry ending in a dead delivery, `redeliver()` and `deadDeliveries()` as server functions, and a daily cleanup of delivered events after seven days (ADR 0030, decided 2026-12-06). The existing typed event seams stay logging-only until the hooks engine. Verified by integration tests on the real queue (a rolled-back event is never delivered) and a two-instance test (each event handled once across both). |
| P2-13 | Core rate limiter | ✅ done | `rateLimit(rule)` counts requests in `rate_limit_bucket` (one row per key, fixed windows aligned to the epoch, unlogged table, hourly cleanup job `core:ratelimit/cleanup`). The two-instance check runs through a test-only route in the multi-instance harness; the lint ban on rate-limiter packages was already active (P0-1). No consumer yet: the REST API, tokens, mail, WebSocket budgets and webhooks come later. |
| P2-14 | Multi-instance test harness | ✅ done | The harness gained a round-robin proxy and `kill`/`restart`/`until` helpers. New S-tests: migration once, cron once across instances and the stored-file cleanup jobs (also after a killed instance); sessions, cache invalidation and the rate limit were covered by earlier tasks. The `test:multi-instance` CI job already existed. |
| P2-15 | User language setting | ✅ done | Takes over from P1-2: the language picker writes the signed-in user's setting (decided). The settings page is `/settings` in the `(app)` route group, and its form is the `setLocale` remote form with the canonical-tag check. A stored locale that is no longer available is kept and shown disabled in the picker. The two-instance check covers a language change on one instance used by another session. `ctx.auth.localeOf(userId)` is the SDK `Auth` contract with the host lookup; no plugin context is built yet (decided 2026-12-06, ADR 0028). |

## Phase 3: plugin runtime and SDK

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P3-1 | SDK package | done |  |
| P3-2 | Registry and dependency resolution | done | Enabling or disabling a plugin calls `rebuildPermissionRegistry()` with the enabled plugins' permissions; a `PermissionRegistryError` keeps the plugin disabled (from P2-4). |
| P3-3 | Vite build plugin | done | The plugin id is `tingbokPlugin.id` in the package.json (decided); routes move to P3-7/P3-8 (decided); migrations are listed per plugin (decided); the sample plugin is test-only (decided). See ADR 0032. |
| P3-4 | Hooks engine | done | The `permission.check` stub is replaced (synchronous, deny-only); `getTimezone()` asks `time.timezone`; `user.*`, `group.changed` and `auth.login` are outbox events (the sign-in through a trigger). Plugins are not active until P3-9 applies a resolution. See ADR 0033. |
| P3-5 | Database isolation | done | Each plugin gets its schema, its login role (password derived from the settings key), a host-managed `_outbox` and per-plugin migrations under an advisory lock; a failing migration rolls back. The outbox relay runs every minute and is exactly-once across instances; purge relays pending events, then drops the schema and role. Enablement tests wait for P3-9, as decided. See ADR 0036. |
| P3-6 | Settings system | done | Global and user values in `plugin_setting`, meeting-type values in `meeting_type.plugin_config` (decided). Secrets are sealed per place and never reach the browser. The form is host-only; the remote functions and admin screens come with P3-9. See ADR 0037. |
| P3-7 | Actions, routes, events and jobs registration | done | Actions are declared in `defineServer` and typed through generated declarations (decided). Token routes answer 401 until API tokens (P9-5), and the webhook stub only acknowledges events until P9-6 (decided). `audit: true` is refused until designed (decided). Plugin events are `<plugin>/<event>` (decided), and P3-6's settings event is renamed to match. See ADR 0038. |
| P3-8 | Client runtime | done | Slots, overrides (each receiving the layer below as `Original`), client pages under `/x` and public pages under `/p/x` with a minimal layout, and `usePlugin` and `usePluginVersion` from `@tingbok/plugin-sdk/client`. The runtime is built per request from the enabled ids. Enablement arrives with P3-9, so the end-to-end journeys activate the sample plugin through a test route; the settings form stays host-only until P3-10. See ADR 0039. |
| P3-9 | Plugin admin UI | done | The admin page (status, reasons, dependencies, enable, disable, remove data with typed confirmation, and the global settings form), the stored enablement and epoch, the bus-driven activation, first-start enabling of the built-ins in `plugins.config.ts` order (once across instances), the once-only server setup before the job queue, `usePluginAccess`, the resolution of translation priority per epoch with the available locales and coverage, and the two-instance journeys (changes, language packs, priority, fallback). Host services that do not exist yet (audit, storage, access, protocols, seo) fail closed. See ADR 0040. |
| P3-10 | Testkit | done | The shared runtime (resolution, activation, hooks, server setup, server context, registrations, plugin database provisioning) moved into the SDK, so the app and the testkit run the same code. `createTestHost` and `FakeClock` in `@tingbok/plugin-sdk/testing`; `conformanceChecks` for the implemented features; `@tingbok/plugin-sdk/testing/vite`; `SettingsForm` exported from `@tingbok/plugin-sdk/ui`; sample plugins as test fixtures; developer guide in `docs/developer/plugins.md`. See ADR 0041. Deferred: fake mail, printer and CalDAV services (no feature yet needs them); conformance checks for lint suppression and quick fixes (P4-16, P4-17), SEO (P7-7), the confidentiality reader (P5), client exports and `usePlugin` variants (the client runtime is not moved); i18n MessageFormat checks (the host compiler owns them); a CI job running the conformance checks against the built-in plugins (no built-in plugin is in the testkit's scope yet). |
| P3-11 | Plugin API versioning check | done | Snapshots are `api.snapshot.json` next to each built-in's `package.json`, generated by running `setup` against stub services and reading export types from TypeScript; the `plugin-versions` job compares them with the base commit; routes and jobs are not part of the snapshot; no built-in exists yet, so the job checks none until P4 adds one. See ADR 0042. |
| P3-12 | SDK packaging and release asset | done | The SDK builds with `@sveltejs/package` into `dist/` and packs `dist/` with a generated manifest (`npm run pack`); tests and `*.example.svelte` files are left out. The message runtime and the 62 component texts moved into the SDK, which ships its compiled catalogue, and the testkit preset defaults to it. CI job `sdk:pack-smoke` installs the tarball into a copy of `tests/fixtures/external-plugin` outside the workspace and checks it; the release attaches `plugin-sdk-<version>.tgz` and its checksum. See ADR 0043 and ADR 0044. |
| P3-13 | Plugin sources and specifiers | done | `src/lib/plugin-runtime/sources.ts`: the `github.com/`, `https://`, `npm:` and `path:` specifiers, `plugins.local.ts` entries, ref resolution through `git ls-remote` (newest release tag by default), and the build checks with a message per failure. Owner answers on 2026-12-07 are in `docs/decisions.md`. The image builder (P3-16) and the build's reading of `plugins.local.ts` are wired. See ADR 0045. |
| P3-14 | Development with hot reload | done | `npm run dev` loads the `path:` plugins of `plugins.local.ts` from folders outside the host (`server/plugin-local.ts`, `server/vite-plugins.ts`, `server/vite-i18n.ts`): the folders are served and watched; a manifest or message regenerates the modules and reloads the page; client code updates through Vite's hot update; a server entry, or a server module that imports the changed file, runs its `setup` again in the app (`src/lib/plugin-runtime/dev.ts`, `reloadServerEntry` in `live.ts`), and a failure is shown in the overlay and keeps the plugin disabled. Jobs resolve their handler when they run (`lateBoundJobs`). Only the development server has this path; the build does not load `plugins.local.ts`. Checked by hand against a fixture outside the host (server edit, failing setup and its fix, message change, client edit, a dependent second plugin); the e2e test against the dev server is not yet automated. See ADR 0045. |
| P3-15 | Plugin CLI, template and git hygiene | done | `tingbok-plugin new <namespace>:<name>` writes the template (`packages/plugin-sdk/template`, with a `.gitignore` and the SDK tarball of the same version in `package.json`) into a folder outside any host checkout (a folder or ancestor with `plugins.config.ts` is refused). `tingbok-plugin check` refuses host files and `file:` dependencies; `check --host <path>` runs the host's plugin checks (manifest, `apiVersion` against the host's SDK, public-API snapshot) through `scripts/plugin-versions.ts --plugin`. The SDK's version follows the app's release (lockstep). Decisions recorded in `docs/decisions.md`. |
| P3-16 | Builder image and `tingbok-build` | done | `scripts/tingbok-build.ts` with the pure parts in `src/lib/plugin-runtime/builder.ts`: `--plugin` specifiers (no `path:`), fetch of git plugins at their resolved commit into a scratch copy, `npm ci --ignore-scripts`, the checks (manifests evaluated as the build does), a `plugins.local.ts` in the scratch copy, `npm run build`, then `build/` replaced. The Dockerfile's `builder` target (git and `tingbok-build`), the example in `docs/examples/plugin-build/`, the CI jobs `plugin:install-smoke` (`scripts/plugin-install-smoke.ts`, run locally: tagged, without a ref, runtime without git, invalid plugin) and `build:builder-image` (tags). The build now reads `plugins.local.ts` and migrations of its folders. Owner answers of 2026-12-08 are in `docs/decisions.md`. |
| P3-17 | Update check | done | `tingbok-build outdated --plugin <spec>…` (`src/lib/plugin-runtime/updates.ts`): each pinned git ref against the newest release tag through `git ls-remote`, the release date from a shallow fetch of that commit, exit 0/1/2; branches and non-release tags are reported as not checked. The builder writes `build/plugin-sources.json` (`builder.ts`). The in-app check (`update-check.ts`): a daily keyed job `core:plugin-updates/check` while `PLUGIN_UPDATE_CHECK=1` (default off), results upserted in `plugin_update_check`, shown in the plugin administration page. Owner answers of 2026-12-08 are in `docs/decisions.md`. Tests: unit, integration, component, a tooling test of the command, and a two-connection multi-instance test. |
| P3-18 | Documentation for plugin developers and operators | done | `docs/developer/plugins.md` and `docs/hosting/plugins.md`, the README hosting section and the link from `CONTRIBUTE.md`. No release exists yet, so both pages also describe the path from a checkout. Fixed on the way (owner's choice): the plugin template gained a client entry, a page and a test (run by `sdk:pack-smoke`); `npm run pack` of the SDK; `plugins.local.ts` left out of image builds; `check --host` compares an external plugin with its own newest release; `npm:` plugins build when they publish `npm-shrinkwrap.json` (covered by `plugin:install-smoke`); references to local working documents removed from tracked files. |

## Phase 4: document format engine

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P4-1 | Parser pipeline | ✅ done | Status characters default to the core registry until the syntax registry (P4-2) supplies them. The wiki-link is an in-repo extension (ADR 0031, decided 2026-12-06). |
| P4-1a | Split parsing | ✅ done | Blocks parse with stand-in definitions for the labels they use, so the combined tree equals the full parse (ADR 0034, decided 2026-12-06). The lint path of this task waits for P4-7. |
| P4-2 | Syntax registry and inline tokens | ✅ done | The registry checks every contribution for conflicts and reports them together. `@name`, `#tag` and plugin triggers are read from text, and `@name` resolves through the `mention.resolve` collect hook by tier, with ambiguity warnings (ADR 0035, decided 2026-12-06). The people registry tier waits for P8-0. |
| P4-14 | Diagnostic type and core rule catalogue | ✅ done | The core catalogue (`src/lib/syntax/rules.ts`) has the 36 core rules with their levels and scopes, and a message in English and German for each. Rule IDs are read by `parseRuleId`, and `blocksPublishing` and `isSuppressible` read the levels. Done before P4-3 by decision of 2026-12-06. |
| P4-3 | Fence blocks | ✅ done | Top-level fences with a registered type name become `block` nodes (`src/lib/syntax/fences.ts`): strict and short form, the bare modes, unclosed or broken front matter kept as an error on the node, raw bodies for `body: "text"` with `bodyText`, and `lintBody` diagnostics mapped to the document. Fences inside lists and block quotes stay code (decided 2026-12-06). The schema check and the body lint are functions that lint (P4-7) calls; `toNode` and the serialiser come later (P4-5). |
| P4-4 | Task lines | ✅ done | The status is its identifier (`resolved`), the checkbox character is sugar that the serializer writes; attribute values take no escapes; a task without text or block is written with its status attribute (decided 2026-12-07). Headings and other `{…}` uses wait for P4-11; the lint of the unknown-flag rule waits for P4-7. |
| P4-5 | Serializer | ✅ done | `serialize(tree, registry, { source, blockForm })` (`src/lib/syntax/serialize.ts`). Nodes that keep their source position are copied byte for byte, and blank text between copied nodes is kept. A changed node and its ancestors must drop their position. Short block form where unambiguous, strict otherwise (decided 2026-12-07). Fences are longer than any fence line inside them. Front matter is written from its YAML Document with the canonical layout. A task that does not fit a line stays a list item until the `todo` fence exists (decided 2026-12-07). The `todo` fence waits for P8-5, and the re-emission of the document's own front matter waits for P4-6. |
| P4-6 | Front matter | ✅ done | `effectiveSchema(type, claims)` compiles the core keys, the declared fields and the plugins' claims into one Valibot schema that keeps unclaimed keys (`src/lib/syntax/frontmatter.ts`), and `unclaimedKeys` lists them for the warning. The meeting type is not in the Markdown, so the caller passes it (decided 2026-12-07). Definitions are injected until the protocol tables (P6-3). The compiled schemas are cached on the bus under the `front-matter` topic (`src/lib/server/front-matter/schemas.ts`), which plugin enablement publishes. The cross-instance test waits for the first consumer (P4-7 or P5-8). |
| P4-7 | Lint | ✅ done | The engine (`src/lib/syntax/lint.ts`) detects the 11 core rules whose input exists (`DETECTED_CORE_RULES`); the other 26 catalogue rules wait for the tasks that own their input, and the mention rules wait for the people registry (P8-0). Block rules run once per agenda block, document rules once on the combined tree, and the full and the split parse give the same diagnostics. The suppression stage is an identity until P4-16. `LintContext` declares directory, attendees and earlier occurrences with empty defaults (decided 2026-12-07). |
| P4-8 | Shorthand expansion | ✅ done | `expand()` is pure and returns the node, its canonical text, the resolved values and warnings. The four examples are golden tests against test-only todo, motion and meeting types until the built-in plugins exist (decided). `now` joins `ExpandContext`, and `mention` and `timeField` join the abbreviation (decided, ADR 0046). The datetime codec accepts the document's space form (decided). Free words are body text; `?` after the type name sets `waiting`. |
| P4-9 | Structured edits and ID assignment | ✅ done | `applyStructuredEdit(ytext, edit, origin, registry)` writes the minimal difference of the serialised tree in one transaction (the registry is the fourth parameter, since parse and serialise need it). The ID pass (`assignIds`) gives IDs through each owner's `assign()`, which now returns no ID for a node it does not own; front-matter entries are offered to the owner, which decides (decided 2026-12-08); task lines belong to the namespace that sets `identity.taskLines` (decided 2026-12-08). The pinned Yjs RC names its text type `Node` (ADR 0047). Rewritten nodes keep their position for the blank text around them. Sequence gaps are possible when an edit races an allocation. [ADR 0047](adr/0047-structured-edits-and-id-assignment.md) |
| P4-10 | Fixtures corpus | ✅ done | 26 realistic and 22 pathological canonical protocols in `tests/fixtures/protocols/`, plus 7 non-canonical variants; `expected.json` lists the rules each file lints to. The corpus uses test-only types until the built-in plugins exist (decided 2026-12-08). The corpus test checks the round-trip, the rules and the split path. `npm run cli -- lint <file>` (`src/lib/syntax/cli.ts`): exit codes and output as decided 2026-12-08, see below. |
| P4-11 | Internal parts and the public version | ✅ done | Trailing blocks on headings and every list item, with `\{` escapes; the `internal` fence reserved by core; access marks on every node; `redactInternal` and the placeholder; the lint rules `core/internal-title` and `core/redundant-internal`; decisions of 2026-12-09 in `docs/decisions.md`. Rendering of placeholders and the protocol table columns come later (P6-3, P5). |
| P4-12 | Nesting rules | ✅ done | The effective matrix over the registered kinds (deny wins, default deny, any ancestor depth, wildcard, rules of absent kinds ignored), kinds read from block types, the internal scope, flagged headings and task lines; the `core/nesting` diagnostic (block scope, critical) names both kinds; structured edits refuse a new violation; `insertCheck` for the editors; the lint rows for unknown blocks and unknown keys were already in place. Decision of 2026-12-09 in `docs/decisions.md`. Indexing of violating nodes waits for P6. |
| P4-13 | Images and attachments | ✅ done | The image rules in `src/lib/syntax/images.ts`: external sources (`core/external-image`), unknown, non-image and internal-from-public attachments (`core/image-attachment`), and missing alternative text (`core/image-alt`) for Markdown images, reference-style images and raw HTML `<img>`. `LintContext.attachments` carries the protocol's attachments. Decisions of 2026-12-09 in `docs/decisions.md`. The attachment route, the rendering and the attachment picker come later (P6-6 and the editors). |
| P4-15 | Suppression parser | ✅ done | The three forms of `lint-ignore` are read from the tree (`src/lib/syntax/suppression.ts`): instance comments at the end of a line with text, scope attributes on headings and items, and the front-matter key of a block; the YAML end-of-line comment is read in front matter. Malformed forms fail closed with a problem code; the diagnostics come with the suppression pass (P4-16). Decisions of 2026-12-09 in `docs/decisions.md`. |
| P4-16 | Suppression pass and diagnostic redaction | ✅ done | The pass (`src/lib/syntax/suppression-pass.ts`) is the last step of `lint()`: it matches the three forms with the diagnostics by line, heading or item range, or block range (raw bodies through a block key only), marks the most specific effective match, and reports `core/malformed-suppression`, `core/unknown-rule-id`, `core/unsuppressible` and `core/unused-suppression`. An error without a reason keeps its message and gets a `core/malformed-suppression` warning. Disabled bundled plugins' rules come from their manifests (`bundledRules`). `lintPublicVersion` (`src/lib/syntax/access.ts`) lints the redacted text. Decisions of 2026-12-09 in `docs/decisions.md`. |
| P4-17 | Plugin lint rules | ✅ done | The engine runs the plugins' `check` functions per scope (`src/lib/syntax/plugin-rules.ts`) with the protocol, its type and the plugin's settings snapshot (`LintOptions.rules`, which the lint command does not pass). A fault (a throw, a result that is not a list, an undeclared rule or alias, an instance on a static rule, a bad instance, offsets outside the text) drops that rule's diagnostics for the run and reports `core/lint-crashed`. The registry checks the level, scope, instances and the presence of a check or `lintBody`. The testkit runs the lint conformance checks through a `SyntaxHarness` the host supplies (namespace, declaration, purity, suppression in every form, quick fixes). Settings reach the rules through the instance's settings store, and a multi-instance test shows a change on one instance on the other. Changeset: minor. |
| P4-21 | Quick fixes: contract, suggestion helper and core fixes | ✅ done | `QuickFix` with a message-reference label and `QuickFixContext` (the lint data and the vocabulary). The host's apply path re-lints, re-runs the provider and writes one structured edit. `suggestReplacements` is in `src/lib/syntax/suggest.ts`. Core fixes: nesting (after a fence, after the whole list, and before an H3/H4 heading; none for H2), relative dates and reminders (decided 2026-12-09), the "Replace with" fixes for flags, keys, blocks, statuses, mentions, categories and proposers. Not done here: the vote-name fix (waits for the motions plugin, P8-6), the lint emission of mention, reminder, category and proposer diagnostics (their owning tasks), the per-rule docs (P4-20), and the render of labels (the editors, P5). Decisions of 2026-12-09 in `docs/decisions.md`. |

## Phase 5: collaboration core and editors

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P5-1 | Bridge spike and fuzz harness | ✅ done | Tiptap headless schema and state (decided 2026-12-09). The fuzz runs 500 seeds in `npm test` and 10 000 nightly (`npm run test:fuzz`). The Yjs 14 RC loses out-of-order updates, so the convergence check follows a state-vector exchange (decided 2026-12-09, ADR 0048). Per-block re-parsing and the cursor mapping wait for P5-7. |
| P5-2 | Collaboration server | ✅ done | Decided 2026-12-10 in `docs/decisions.md`: groups are checked on each heartbeat once the snapshot is older than the refresh interval minus one heartbeat; limits are code constants in `src/lib/server/collab/limits.ts`; attribution is a no-op until P5-4 |
| P5-3 | Persistence | ✅ done | Decided 2026-12-09 in `docs/decisions.md`: `compiled_up_to_id` is a bigint with no foreign key (compaction deletes merged updates); attribution is recorded through a seam that P5-4 implements (no `document_attribution` table yet); compaction is queued at 500 updates, with no automatic versions. Appends share a per-protocol advisory lock that compaction takes exclusively. |
| P5-4 | Attribution store | open |  |
| P5-5 | Source editor | open |  |
| P5-6 | Undo and redo | open |  |
| P5-7 | Visual editor | open |  |
| P5-8 | Front-matter form | open |  |
| P5-9 | Preview pane | open |  |
| P5-10 | Connection UX | open |  |
| P5-11 | History UI | open |  |
| P5-12 | Collapsing agenda items and subheadings | open |  |

## Phase 6: meeting types and protocols

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P6-1 | Schema and migrations for meeting types and protocols | ✅ done | Decided 2026-12-09 in `docs/decisions.md`: all `meeting_type` columns now; name and short name NOT NULL from the start, so a database with a meeting type cannot upgrade until it is named; no `template_id` before P7; `compiled_up_to_id` a plain uuid until P5-3. The empty changeset is the schema-only change. |
| P6-2 | Recurrence | open |  |
| P6-3 | Meeting type admin | open | Records access-list changes with `auditAccessListsChanged()` in the transaction that replaces the lists (decided in P2-6). |
| P6-4 | Protocol create, list and view | open |  |
| P6-5 | Indexer | open |  |
| P6-6 | Attachments | open |  |
| P6-7 | Search and dashboard | open |  |
| P6-8 | Core hook emitters | open |  |
| P6-9 | Access enforcement | open |  |
| P6-10 | Lifecycle and compile | open | Blocked on Q27 until asked. |
| P6-11 | Screenshot tooling | open |  |

## Phase 7: PDF export, stored exports, publishing

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P7-1 | HTML renderer | open |  |
| P7-2 | Chromium pool and export routes | open |  |
| P7-3 | Template admin | open |  |
| P7-4 | Publishing | open |  |
| P7-5 | Public pages | open | Blocked on Q6 until asked. |
| P7-6 | No-JavaScript journeys | open |  |
| P7-7 | SEO, sharing metadata and indexing | open |  |

## Phase 8: built-in plugins

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P8-0 | People | open | Blocked on Q20, Q21, Q22, Q28 until asked. |
| P8-1 | Attendance | open |  |
| P8-2 | Calendar: accounts, source events, push | open | Blocked on Q12, Q19 until asked. |
| P8-3 | Calendar: feed | open |  |
| P8-4 | Calendar: pull and the Upcoming block | open | Blocked on Q18 until asked. |
| P8-5 | Todos | open | Blocked on Q24–Q27 until asked. |
| P8-6 | Motions | open | Blocked on Q23, Q24 until asked. |
| P8-7 | Printer | open | Blocked on Q13 until asked. |
| P8-8 | Meetings | open |  |
| P8-9 | Mail | open |  |
| P8-11 | Search | open |  |
| P8-10 | Plugin matrix tests | open |  |

## Phase 9: rules, lock enforcement, API, webhooks

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P9-1 | Rules engine | open |  |
| P9-2 | Invitations | open |  |
| P9-3 | Agenda lock | open | Blocked on Q14 until asked. |
| P9-4 | REST API and OpenAPI 3.1 | open |  |
| P9-5 | API tokens | open |  |
| P9-6 | Webhooks | open |  |
| P9-7 | Append endpoint | open |  |

## Phase 10: documentation, hardening, release

| Task | Summary | Status | Notes |
| --- | --- | --- | --- |
| P10-1 | In-app docs | open |  |
| P10-2 | Accessibility pass | open |  |
| P10-3 | Security pass | open |  |
| P10-4 | Performance pass | open |  |
| P10-5 | Reproducibility and from-zero | open |  |
| P10-6 | Upgrade path test | open |  |
| P10-7 | Finish README and CONTRIBUTE | open |  |
| P10-8 | First release | open | Cut by the project owner. |
