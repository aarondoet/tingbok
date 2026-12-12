# Decisions

The project owner's decisions on open questions, with their date. One line each: the decision and the facts others need (names, values, consequences that constrain other work). Architectural decisions are described in full in an ADR under [`docs/adr/`](adr/), linked from the line where one exists. Task order, sequencing and implementation details are not recorded here.

Open questions are listed with their options in [`docs/open-questions.md`](open-questions.md). Each one moves here when it is answered.

## Process

- **Decisions are recorded as one line each** (2026-12-06): the decision and the facts that constrain other work, with a link to the ADR where one exists. Task order, sequencing and implementation details are not recorded; the full entries before this change are in git history.
- **Default branch is `master`** (2026-12-02): CI, the branch ruleset, pull request bases and release workflows target `master`.
- **The implementing agent pushes, opens and merges task pull requests** (2026-12-02): one branch per task (`p<phase>-<n>-<slug>`), a pull request against `master`, merged with a merge commit once every required check is green. Never a direct push to `master`, never a force-push of a branch with an open pull request except to fix its own unreviewed commits. Only the owner merges the "Release vX.Y.Z" pull request or runs `release:cut` for real.
- **The repository is public and `master` is protected by a ruleset** (2026-12-02): `.github/rulesets/master.json` requires every CI job and a pull request, allows only merge commits and forbids deleting or force-pushing. Repository admins can bypass it, for the release commit only.

## Release pipeline

- **Q10, release trigger** (2026-12-02): both flows. The default is the Release PR kept by Changesets; `release:cut` (`workflow_dispatch`, inputs `bump_override` and `dry_run`) cuts a release at once. Both share the `release` concurrency group and the same jobs. [ADR 0017](adr/0017-release-pipeline.md)
- **Q11, runners and platforms** (2026-12-02): GitHub-hosted `ubuntu-latest`, images for `linux/amd64` only. [ADR 0017](adr/0017-release-pipeline.md)
- **Q17, no pre-release channel in v1** (2026-12-02): only stable semver releases.
- **Release setup** (2026-12-02): without `RELEASE_TOKEN`, the release jobs log a notice and skip, and `release:cut` runs as a dry run only. The `v*` tags are protected by a ruleset (`.github/rulesets/tags.json`) that lets only admins create, move or delete them. Every push to `master` publishes `edge` and `sha-<short>` images. A version's `Upgrade:` paragraphs head its changelog section.
- **Image scanning and SBOM with Trivy** (2026-12-02): the scan fails on HIGH or CRITICAL vulnerabilities that have a fix; the SBOM is CycloneDX.
- **Release flows are verified by dry runs only** (2026-12-02): no test releases. The first real release exercises tag publishing, the GitHub Release and the immutability check.
- **The slim image is a build target, not published** (2026-12-02): `docker build --target slim .` builds it; CI publishes only the default image.

## Build and configuration

- **Q16, custom server entry** (2026-12-02): `server/index.ts` wires `node:http`, adapter-node's handler and the collaboration upgrade function. It imports nothing from `src/lib` and is bundled by a small Vite SSR build; the upgrade function is registered from `hooks.server.ts` on a global symbol. [ADR 0002](adr/0002-server-entry.md)
- **Origin from `PUBLIC_URL`** (2026-12-02): adapter-node 6 still reads `ORIGIN` at runtime, so the validated `PUBLIC_URL` is handed to it as the origin and `kit.paths.origin` is never set. One image serves any deployment. [ADR 0001](adr/0001-stack-pins.md)
- **Node.js 26.14.0** (2026-12-02): `.node-version` and `engines.node` pin it; it matches `node:26-slim`. [ADR 0016](adr/0016-node-and-npm.md)
- **App version** (2026-12-02): the root `package.json` `version` (bumped by the release flow), inlined at build time, overridable at runtime by `APP_VERSION`.
- **Configuration** (2026-12-02): variables are declared with formats in `src/env.ts`, none required. `src/lib/server/config.ts` checks the required ones, resolves secrets and logs warnings, and is the only reader of `process.env`. An invalid configuration ends the process with every problem listed.
- **`SETTINGS_ENCRYPTION_KEY`** (2026-12-02): base64 of exactly 32 random bytes (`openssl rand -base64 32`), the AES-256-GCM key. Other keys, such as plugin role passwords, are derived from it with HKDF. The app refuses any other length or encoding.
- **Empty or unusable system time zone counts as UTC** (2026-12-02): an empty `TZ` counts as unset; a system zone that is not a usable IANA zone counts as UTC.
- **Caddy is the round-robin proxy of the multi-instance example** (2026-12-02): `caddy:2.11`, `deploy/caddy/Caddyfile` (moved from `deploy/Caddyfile` on 2026-12-07), `lb_policy round_robin`, health checks on `/readyz` (changed from `/healthz` on 2026-12-07).
- **The coverage gate runs all test layers in one Vitest run** (2026-12-02): `coverage:gate` runs `npm test` with PostgreSQL and Chromium, so it agrees with `npm run verify`. The required check names are unchanged.
- **Secrets can always be given as a variable, a file or a mounted secret** (2026-12-03): enforced by `tests/tooling/secrets.test.ts`; the rule is in `.claude/rules/code-style.md`.

## Plugin API versioning

- **Plugin API snapshots and the version check** (2026-12-07): each built-in plugin has `api.snapshot.json` in its folder, generated by running its `setup` against stub services and reading export types from TypeScript. The `plugin-versions` job compares it with the base commit: removal or change needs a major bump, addition a minor bump, and the committed snapshot must match the code. Routes and jobs are not part of it. [ADR 0042](adr/0042-plugin-api-versioning.md)

## Plugin sources

- **Q36, plugin distribution** (2026-12-07, owner): third-party plugins come from git references (`github.com/<owner>/<repo>[/<subdir>][@<ref>]`, and any HTTPS git URL as `https://<host>/<path>[:<subdir>][@<ref>]`, where a colon after the repository path names a subdirectory, as in `https://gitlab.com/org/group/project:printer/ipp@v0.3.1`) in addition to npm packages. Local folders use `path:<folder>` in both `plugins.local.ts` and the image builder, with no version; the builder reports them as not reproducible. There is no `file:` specifier, and the earlier development-only limit on `path:` is dropped. [ADR 0045](adr/0045-plugin-distribution.md)
- **Q37, omitted ref** (2026-12-07, owner): an omitted ref or `latest` means the newest release tag `vX.Y.Z`; pre-releases are skipped, and a repository without one needs an explicit ref. A branch is used only when named and is reported as not reproducible. [ADR 0045](adr/0045-plugin-distribution.md)
- **Q38, trust of plugin installs** (2026-12-08, owner): the operator's choice of plugin is the trust decision. The docs say so next to the install steps; the builder installs with `npm ci --ignore-scripts`. No signed-tag requirement and no owner allowlist in v1. [ADR 0045](adr/0045-plugin-distribution.md)
- **Q39, update notice** (2026-12-08, owner): the running app shows plugin update notices in the admin overview; an environment variable switches the check on or off. Default off (not set means no check and no notice). The check runs daily as a keyed job, results are stored in the database, and nothing is ever installed. Owner also chose for `tingbok-build outdated`: a pinned commit SHA counts as current when the newest release tag points at it, and branch pins are reported as not checked without changing the exit code (0 when nothing newer exists).
- **Release date in `tingbok-build outdated`** (2026-12-08, owner): the date of the newest release is read by a shallow fetch of that one commit object (depth 1, blobs filtered, into a temporary bare repository, no checkout). No history and no working tree are downloaded.
- **Runtime pins** (2026-12-08, owner): `tingbok-build` writes `build/plugin-sources.json` with each plugin's specifier, resolved tag or commit and reproducibility. The running app reads it for the update check and the admin overview; it is written at build time, nothing is installed at run time.
- **Plugins from `plugins.local.ts` in the build** (2026-12-08, owner): the production build reads `plugins.local.ts` as well as development does, so the image builder can list the plugins it fetched. The builder writes `path:` entries into its scratch copy; a user's own `plugins.local.ts` with a git or npm entry is refused by the build as before.
- **Fixture plugin repository in CI** (2026-12-08, owner): the `plugin:install-smoke` job serves its fixture repository with `git daemon` and rewrites the fixture's `https://` address to `git://` with a git URL rewrite, so the specifiers stay as written and no certificate is needed.

## Plugin SDK and UI

- **SDK packaging** (2026-12-07): the SDK is built with `@sveltejs/package` into `dist/`, and `npm run pack` packs `dist/` with a generated manifest whose exports point into `dist/`. The workspace manifest keeps its exports pointing at `src/`, so nothing needs a build inside the workspace. `typescript` is an optional peer, for the `./tooling` entry only. [ADR 0043](adr/0043-sdk-packaging.md)
- **The SDK owns the message runtime and its component texts** (2026-12-07): the runtime (`runtime`, `functions`, `locales`) and the 62 `ui_*` messages move into the SDK, and the SDK build ships a compiled catalogue. The host keeps re-export modules at the old paths. [ADR 0044](adr/0044-sdk-owns-the-message-runtime.md)
- **The plugin SDK is `@tingbok/plugin-sdk`** (2026-12-02): not published to a registry in v1; marked `private`. Import paths such as `…/time` and `…/ui` are public plugin API.
- **Q15, plugin SDK distribution** (2026-12-02): packable (`sdk:pack-smoke`), and its tarball is attached to every GitHub Release.
- **Test-only routes exist only in development and e2e builds** (2026-12-02): builds with `TINGBOK_TEST_ROUTES=1` include `src/routes/(test)/` and the test fixtures (the French message source, the sample plugin, the permission fixture). Every other build, the image included, has none of their code. `scripts/check-no-test-routes.ts` checks the image.
- **Remote functions with a `noPermission` reason** (2026-12-03): a remote function may skip the permission check if it gives a non-empty reason, kept in its definition. Otherwise it names `{ permission, resource? }`. The language picker keeps `core:locale.choose`.
- **Remote functions are tested by running their definition** (2026-12-03): `tests/helpers/remote.ts` runs the schema, permission, transaction and typed errors as SvelteKit would. One e2e test covers the HTTP round trip.
- **Typed errors** (2026-12-03): a thrown SvelteKit HTTP error with body `App.Error = { message, code }`; `code` is a typed union and `message` is localised on the server. `requirePermission()` uses it for 401 and 403.
- **A rule that allows everyone** (2026-12-03): the rule kind `{ anyone: true }`, for global permissions only; `core:locale.choose` uses it.
- **Permissions carry labels from the start** (2026-12-03): `label` is a required message reference.
- **Language switching reloads the page** (2026-12-02): the picker is a native form post, with or without JavaScript, so the page never mixes languages.
- **Gallery examples beside the components** (2026-12-02): each component has a `<Name>.example.svelte`. `tingbok/no-svelte-raw-text` is off for `*.example.svelte` only; the examples are dev-only and never translated. The gallery's examples load only in test-route builds.
- **Overlays use the platform** (2026-12-02): `<dialog>` with `showModal()` for Modal and Drawer; `popover` and CSS anchor positioning for the other layers. No positioning dependency.
- **Combobox** (2026-12-02): single and multiple choice, filtering and asynchronous options, no free text; values go through hidden inputs so it works in ordinary and remote forms.
- **Confirmations need JavaScript** (2026-12-02): without JavaScript a critical form is sent and runs unconfirmed; the server checks every action regardless. `@aarondoet/svelte-enhanced-form` attaches `ConfirmDialog`; the SDK re-exports it unchanged.
- **Date and time pickers** (2026-12-02): our own text field in the locale's short numeric format, with a calendar popover and a time list. A hidden input submits the ISO value. `:date` and `:datetime` accept the MessageFormat 2 field options. Times that do not exist or are ambiguous in the time zone get a hint; the value stays a `PlainTime`.
- **DataTable** (2026-12-02): typed columns, sortable headers as real links (`aria-sort`), real row checkboxes so forms work without JavaScript, a footer snippet for `Pagination`.
- **Pagination** (2026-12-02): numbered real links, `aria-current="page"`, Previous and Next disabled (not links) at the ends.
- **Shell on small screens** (2026-12-02): below `md`, the navbar links and sidebar sit in a `<details>` "Menu" that opens without JavaScript.
- **Visual baselines come from CI's Playwright image** (2026-12-02): the `visual` Playwright project; baselines change only deliberately.
- **Page titles come from load data** (2026-12-02): a page returns `title` as a message reference from its universal load.
- **`NoScriptNotice` is in the SDK** (2026-12-02): plugin pages that need JavaScript use the same notice.
- **Static fallback error page** (2026-12-02): `src/error.html`, bilingual, no JavaScript needed.
- **Browser tests run before the other layers** (2026-12-02): the component layer has `sequence.groupOrder` 0, so no container runs during browser tests. [testing rule](../.claude/rules/testing.md)
- **E2E tests wait for hydration** (2026-12-02): the root layout sets `data-hydrated` on `<html>`; the e2e `test` has `gotoHydrated(url)`.
- **UI polish** (2026-12-05): a small-screen menu closes on an outside click; `Modal` and `Drawer` close on a backdrop click; without JavaScript the date and time pickers render the native `<input type="date|time">` (CSS switches on the `scripting` media feature, so there is no flash); the calendar goes from days to months to years, with a Today button; the time picker has a Now button; the theme toggle cycles system, light and dark; buttons get `cursor: pointer`; controls are 28 px high (`--spacing-control`); the main content is at most `80rem` wide.
- **Sign-in page, navbar and sign-out** (2026-12-03): `/login` with one "Sign in" form post; the navbar shows Sign in, or the name with Sign out. Sign-out ends only the app's session; the provider's session stays. The user returns to the page they came from (same-site paths only). No page requires sign-in yet.

## Database and jobs

- **`DB_POOL_MAX`** (2026-12-02): whole number 1 to 100, default 10.
- **Every instance migrates at startup** (2026-12-02): under an advisory lock; there is no `MIGRATE_ON_START` switch. An instance that cannot migrate logs why and exits with 1. [ADR 0022](adr/0022-database-migrations-and-roles.md)
- **A separate, optional migrator login** (2026-12-02): `DB_MIGRATE_USER` and `DB_MIGRATE_PASSWORD` (a secret). The migrator owns the schema and grants `DB_USER` its privileges, re-applied on every run. Setting only one of the two is a configuration error. [ADR 0022](adr/0022-database-migrations-and-roles.md)
- **Schema version and compatibility range** (2026-12-02): the schema version is the migration count, written in the migrations transaction. `schema_version.compatible_from` is raised by contract migrations. Code is in range when `compatible_from ≤ code ≤ schema version`. [ADR 0022](adr/0022-database-migrations-and-roles.md)
- **`/readyz`** (2026-12-02): checks `database` and `schema`; 200 when both pass, 503 otherwise, with no host names or secrets.
- **UUIDv7** (2026-12-02): the column helper `id()` uses the database's `uuidv7()`; an in-repo generator covers IDs needed before an insert.
- **`instance_setting`** (2026-12-02): `key`, `value jsonb`, `version`, `updated_at`; each key has a Valibot schema; writes raise `version` and may require an expected version. Who changed a setting goes to the audit log.
- **Seeds are a development command, never in the image** (2026-12-02): `npm run seed [-- --seed <n>]`; idempotent, named, in an append-only registry; refuses `NODE_ENV=production`.
- **The migrating login installs the job queue; the app login works it** (2026-12-05): the migrating login installs the queue at startup under an advisory lock; `DB_USER` gets the grants it needs on the `pgboss` schema. Nothing at runtime needs DDL. [ADR 0025](adr/0025-jobs-with-pg-boss.md)
- **The daily audit purge runs at 03:30 in the instance zone** (2026-12-05): cron `30 3 * * *`; scheduled only while `AUDIT_RETENTION_DAYS` is set. [ADR 0025](adr/0025-jobs-with-pg-boss.md)
- **Plugin database provisioning** (2026-12-06): the migrating login (`DB_MIGRATE_USER`, else `DB_USER`) creates each plugin's schema and login role, owns the schema and runs its migrations. The plugin role gets `SELECT, INSERT, UPDATE, DELETE` on its own schema, re-granted after every run. The migrating login needs CREATEROLE; a separate migrator grants it only there. [ADR 0006](adr/0006-plugin-database-isolation.md)
- **Plugin pools** (2026-12-06): `PLUGIN_DB_POOL_MAX` (default 2 per plugin) and `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` (default 60). The budget is `instances × plugins × PLUGIN_DB_POOL_MAX`; the README documents it with PgBouncer. Core's `DB_POOL_MAX` is unchanged. [ADR 0006](adr/0006-plugin-database-isolation.md)
- **Plugin enablement is tested at the runner** (2026-12-06): P3-5 provides provisioning and migration; a failed migration rolls back and returns a typed error; two instances migrate once. The disabled state is asserted once the enablement store exists (P3-9).
- **Purge relays pending events, then drops the schema** (2026-12-06): the purge runs only for a disabled plugin. In one transaction it relays the plugin's pending `_outbox` rows to `event_outbox`, drops the schema (CASCADE) and its role, after ending the plugin's pool. It is audited. P3-9 places it behind `ConfirmDialog`.

## Authentication and groups

- **`auth.login` is a typed seam until the hooks engine** (2026-12-03), now recorded by a trigger. [ADR 0033](adr/0033-hooks-engine.md)
- **`requireUser()`** (2026-12-03): answers 401 without a session.
- **The authentication secret is derived from `SETTINGS_ENCRYPTION_KEY`** (2026-12-03) with HKDF. No new variable.
- **The client address comes from adapter-node** (2026-12-03): `ADDRESS_HEADER` and `XFF_DEPTH` configure it behind a proxy. The app replaces `X-Forwarded-For` with that single address before better-auth sees the request, and better-auth trusts it.
- **OIDC settings and `Secure` cookies** (2026-12-03): `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (a secret) are required; `OIDC_SCOPES` defaults to `openid profile email offline_access`. Cookies are `Secure` whenever `PUBLIC_URL` is `https`. The compose files read them from the environment, with the client secret as the Docker secret `oidc_client_secret`.
- **better-auth serves only an allowlist of endpoints over HTTP** (2026-12-03): `HTTP_ENDPOINTS` in `src/lib/server/auth/auth.ts` names them; today only the provider callback (`/callback/:id`). Other paths under `/api/auth/` get the app's 404.
- **The app refreshes groups itself** (2026-12-03): better-auth's `better-auth/oauth2` exports, with the same token request and client authentication; tokens are stored encrypted in `account`. [ADR 0023](adr/0023-group-snapshot-and-app-side-refresh.md)
- **The refresh is claimed with a lease, not an advisory lock** (2026-12-03): `user_group_sync.refreshing_until` (compare-and-set, about 15 seconds) and `retry_after` (at most 60 seconds). Requests that lose the claim serve the stored snapshot. [ADR 0023](adr/0023-group-snapshot-and-app-side-refresh.md)
- **Groups are refreshed in the background; the maximum age is 24 hours** (2026-12-03): `GROUPS_MAX_AGE_SECONDS` defaults to 86400. A background job refreshes every user with an unexpired session every `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` (default 14400). The per-request refresh stays at `GROUPS_REFRESH_INTERVAL_SECONDS` (300). [ADR 0023](adr/0023-group-snapshot-and-app-side-refresh.md)
- **Name, email and username follow the provider** (2026-12-03): at every sign-in and every refresh with a new verified ID token. `user.username` holds `preferred_username`. `user.updated` lists the changed fields. The language setting is never touched by sign-in.
- **Group and user events are typed seams until the outbox** (2026-12-03): one emit function per event, called with the transaction that makes the change. [ADR 0030](adr/0030-transactional-outbox.md)
- **The "no groups received" page is shown once after signing in** (2026-12-03): a missing or malformed claim ends on `/no-groups`; the user is signed in without groups; nothing is stored, only logged.
- **Ending a session after a failed refresh** (2026-12-03): every session of the user is deleted (they share one refresh token) and the cookie cleared. A page request goes to sign-in with a message; other requests stay signed out, so protected remote functions answer 401.
- **An ended session says why** (2026-12-03): `session-expired` (the provider could not be reached for a while) and `session-ended` (the provider rejected the account), each with its own EN and DE message.
- **Server requests go through `#lib/server/http/fetch.ts`** (2026-12-03): timeout, no redirects, a user agent. The identity provider is exempt from the private-address guard.
- **The Keycloak check runs nightly** (2026-12-03): `.github/workflows/idp-keycloak.yml`, nightly and on demand, not a required check.
- **The groups snapshot is in `event.locals`** (2026-12-03): `event.locals.user.groups`, never copied into the session.
- **The access lists have a minimal meeting type table** (2026-12-03): `meeting_type (id, anonymous_read)` and `meeting_type_access (type_id, level, group_name)`, with a check on the level.
- **The access-list cache** (2026-12-03, bus wiring 2026-12-06): a per-instance cache with `invalidateTypeAccess(tx)`, a 30-second TTL safety net, and a `cache` bus topic `type-access` that every instance drops on. [ADR 0029](adr/0029-bus-over-postgresql-listen-notify.md)
- **Anonymous list queries get a `published` filter kind** (2026-12-03): admits only rows with a published condition; anonymous visitors get `public` on published protocols of types that allow anonymous reading.
- **The system actor passes every check** (2026-12-03): `can` true for every known permission, `manage` access. Unknown permissions, type-scoped permissions without a resource and unknown types are still denied, and `permission.check` can still deny.
- **A token's level is capped by its scopes** (2026-12-03): `manage` needs `core:meeting-type.manage` on the type, `editorial` `core:protocol.edit`, `internal` `core:protocol.read-internal`, `public` `core:protocol.read`; otherwise `none`.

## Audit log

- **Q8, audit retention** (2026-12-03): off by default. `AUDIT_RETENTION_DAYS` sets the purge age. `node build/audit-purge.js [--older-than-days N]` purges; the daily job comes with P2-8. Without the variable and without the flag nothing is deleted. Every purge writes its own entry. [ADR 0024](adr/0024-audit-log.md)
- **Only the audit purge login may delete entries** (2026-12-03): optional `DB_AUDIT_PURGE_USER` and `DB_AUDIT_PURGE_PASSWORD` (both or neither); unset, the migrating login purges. A trigger rejects every `UPDATE`, every `TRUNCATE` and every `DELETE` by another login. [ADR 0024](adr/0024-audit-log.md)
- **Verification after a purge starts at a recorded anchor** (2026-12-03): the purge writes `core:audit.purged` with the cutoff, the count and the anchor (the `prev_hash` the remaining chain starts with). The newest entry is never purged.
- **The database keeps the chain** (2026-12-03): a trigger writes `core:auth.login` for each session insert; a `BEFORE INSERT` trigger on `audit_log` assigns `seq` (from `audit_log_seq`), `prev_hash` and `hash` via `audit_row_hash()`, which `verify()` recomputes. [ADR 0024](adr/0024-audit-log.md)
- **What counts as a failed sign-in** (2026-12-03): every callback that ends without a session (provider error, invalid state, failed token or ID-token check, rate limit). A sign-in with a missing groups claim is not a failure. No token or code is logged.
- **Access-list changes** (2026-12-03): `auditAccessListsChanged()` in `#lib/server/audit/core.ts` records the four lists before and after; the meeting type admin (P6-3) calls it in the same transaction.
- **The CSV export of the audit log is not audited** (2026-12-05): a read; `core:audit.exported` is not added.
- **The audit viewer's access-list rows come from a test-only seed until P6-3** (2026-12-05): the e2e seed uses the same helper.

## Permissions overview

- **Where a permission is used: a declared list, checked by a test** (2026-12-05): each permission lists `uses` (repository paths of the routes and remote functions that check it); a unit test keeps the lists true.
- **The known groups** (2026-12-05): the union of the SSO snapshot table (with last-seen time), the admin group and every group named in an access list, each showing where it is used.
- **The permissions overview is gated by `core:permission.read`** (2026-12-05): global, rule `admin`.
- **Plugin permissions in the overview come from a fixture in e2e builds** (2026-12-05): production builds do not contain it.

## Libraries

- **Yjs 14 release candidates, pinned exactly** (2026-12-02): `@y/y` 14.0.0-rc.30 with `@y/protocols` and `@y/codemirror`. Yjs stays behind the `AttributionStore` interface until 14.0 is final. [ADR 0007](adr/0007-collaboration-server.md)
- **In-repo IPP encoder** (2026-12-02): no usable npm library (`ipp` uses `arguments.callee`, `@sealsystems/ipp` depends on `moment`, `ipp-encoder` is unmaintained). A small RFC 8010 encoder, about 70 lines, listed in `docs/dependencies.md`; tested against CUPS' `ippeveprinter`.

## Stored files, observability, bus, plugins

- **The storage settings use the `STORAGE_` prefix** (2026-12-05): `STORAGE_BACKEND` is `local` (default) or `s3`; `STORAGE_LOCAL_DIR` is required for `local`, with no default. [ADR 0026](adr/0026-stored-files.md)
- **The S3 adapter uses the AWS SDK for JavaScript v3** (2026-12-05): both packages are devDependencies (Vite bundles them). [ADR 0026](adr/0026-stored-files.md)
- **Links to local files are HMAC-signed**, keyed from `SETTINGS_ENCRYPTION_KEY` (2026-12-05): expiring `/storage/<token>` links, verified by an app route. No new secret. [ADR 0026](adr/0026-stored-files.md)
- **Cleanup grace periods**: `STORAGE_PENDING_GRACE_SECONDS` 3600 (pending uploads), `STORAGE_ORPHAN_GRACE_SECONDS` 86400 (unreferenced objects) (2026-12-05).
- **`stored_file` has no owner column** (2026-12-05): ownership is known through the referencing entity.
- **Upload limits are passed in by the caller** (2026-12-05): `{ maxBytes, mimeTypes }`.
- **The S3 contract tests run against `adobe/s3mock`, not MinIO** (2026-12-05): the MinIO image cannot be pulled. The mock does not check request signatures, so signing is tested separately. [ADR 0026](adr/0026-stored-files.md)
- **The signed-link route comes with its first consumer** (2026-12-05): attachments (P4-13, P6-6) add the access checks.
- **`/metrics` needs a token and is absent without one** (2026-12-05): `METRICS_TOKEN` (a secret), compared in constant time. [ADR 0027](adr/0027-observability.md)
- **The storage check in `/readyz` looks at the directory only** (2026-12-05): exists and is writable, using `access(2)`.
- **Instance IDs are generated per process** (2026-12-05): a UUIDv7 at startup, with optional `INSTANCE_ID`, carried on every log line. [ADR 0027](adr/0027-observability.md)
- **The locale helper is an SDK contract** (2026-12-06): `localeOf(userId)` from `@tingbok/plugin-sdk/auth`, backed by the user table. [ADR 0028](adr/0028-sdk-auth-locale-contract.md)
- **The first resync reaches handlers added after startup** (2026-12-06): `createBus` resolves once the instance listens; a handler added to a live bus also runs once. [ADR 0029](adr/0029-bus-over-postgresql-listen-notify.md)
- **Cache invalidation names topics as strings** (2026-12-06): one topic or an array, published as a `cache` message in the writer's transaction. [ADR 0029](adr/0029-bus-over-postgresql-listen-notify.md)
- **SemVer helpers use the `semver` package** (2026-12-06): a devDependency of the app and a peer dependency of the SDK.
- **Document-format types are structural stubs in the SDK** (2026-12-06): `SyntaxNode`, `SyntaxRoot`, `Diagnostic`, the contexts and `QuickFix`, with no new type dependency.
- **Plugin build** (2026-12-06): a `tingbokPlugin.id` in each plugin's `package.json`, checked against the manifest; `virtual:plugins/migrations` lists each plugin's own `drizzle/` folder in `plugins.config.ts` order, nothing merged. [ADR 0032](adr/0032-plugin-build.md)
- **Route lists are not part of the build** (2026-12-06): plugin route conflicts are checked when the client entry registers its pages. [ADR 0032](adr/0032-plugin-build.md)
- **Plugin registry conflicts** (2026-12-06): `resolvePlugins` blocks the later plugin in startup order that claims a permission id, block language or alias, abbreviation, checkbox character, inline trigger, identity namespace, lint rule id or route path an earlier one has. The enabled-set store and the enable/disable bus message come with P3-9.
- **Outbox deliveries are tracked in their own table** (2026-12-06): `outbox_delivery` (one row per event and handler; pending, delivered or dead). Dead deliveries can be redelivered. [ADR 0030](adr/0030-transactional-outbox.md)
- **Redelivery is a server function for now** (2026-12-06): `deadDeliveries()` and `redeliver(id)`; the admin page comes later.
- **Events are removed after seven days** (2026-12-06): a daily job removes events dispatched more than seven days ago with no open delivery; dead ones stay. [ADR 0030](adr/0030-transactional-outbox.md)

- **Plugin settings storage** (2026-12-06): meeting-type settings live in a `plugin_config` jsonb column on `meeting_type` (keyed by plugin id); global and user settings live in the `plugin_setting` table (`plugin_id`, `scope`, `scope_id`, `value`). [ADR 0037](adr/0037-plugin-settings.md)
- **Settings form kinds are strict** (2026-12-06): the form and manifest validation accept only the Valibot kinds the specification's built-ins need; any other kind fails manifest validation.
- **Settings form is in the SDK** (2026-12-07, superseding the host-only decision of 2026-12-06): `SettingsForm` is exported from `@tingbok/plugin-sdk/ui` (moved from `src/lib/components/settings/` in P3-10, the owner's choice). Its messages are `ui_settings_form_*` in the core catalogue. [ADR 0041](adr/0041-plugin-runtime-and-testkit-in-the-sdk.md)
- **Write-only secrets** (2026-12-06): a blank secret keeps the stored value; `null` clears an optional one; the form never receives the stored value.
- **`usePlugin` and `usePluginVersion` come from `@tingbok/plugin-sdk/client`** (2026-12-07): a separate subpath, so components import them without the server entry. [ADR 0039](adr/0039-client-runtime.md)
- **Public plugin pages use a minimal layout** (2026-12-07): `/p/x/<namespace>/<name>/...` has a skip link, the `public.header` slot, a sign-in link and a main landmark, and no app navigation.
- **E2E journeys activate the sample plugin in a test route** (2026-12-07): `/test/plugin-pages` sets the active plugins for the tests; enablement itself arrives with P3-9.
- **A client entry registers synchronously** (2026-12-07): a Promise returned by `defineClient` is refused, and a plugin whose client setup fails contributes nothing. [ADR 0039](adr/0039-client-runtime.md)

- **The plugin admin page is the only place to enable, disable and remove a plugin's data in this release** (2026-12-07): the plugin settings form and the two-instance end-to-end journeys of P3-9 are follow-ups. [ADR 0040](adr/0040-plugin-enablement.md)
- **The plugin settings form and the two-instance journeys are part of P3-9** (2026-12-07): the owner asked for them in this release, so the follow-up note above is superseded. The admin page edits the global settings of each plugin that declares them, through `SettingsForm` (in the SDK since P3-10), which needs JavaScript and shows a notice without it. The two-instance journeys run in `tests/multi-instance/plugin-enablement.test.ts`.
- **Disabled plugins are named by their own texts** (2026-12-07): the admin page resolves each bundled plugin's title, description and settings texts from its own message source and core, whether or not the plugin runs, so a disabled plugin is never shown by its message key. Messages of other pages still resolve through the active sources only. Owner's choice (AskUserQuestion) over listing disabled plugins by id or keeping their sources active below core.
- **First start enables the built-in plugins once** (2026-12-07): on a database whose enablement was never stored (no plugin row and epoch 0), the built-ins are enabled in `plugins.config.ts` order, under a database lock, through the admin's enable command. A later start changes nothing, so a built-in added by an upgrade stays disabled until an administrator enables it. A built-in that cannot run is reported and left disabled. [ADR 0040](adr/0040-plugin-enablement.md)
- **A plugin's message keys resolve on the server through `virtual:plugins/messages`** (2026-12-07): a server-only module maps each bundled plugin's key prefix to its message functions, so the settings' titles resolve on the server; the browser never receives the functions.
- **Test builds include two language packs** (2026-12-07): `tests/fixtures/plugins/pack-a` and `pack-b` translate one core key into Swedish (`sv`). They exist only in test builds and are used by the two-instance journeys.
- **Enablement is one stored row per plugin, and every change bumps the activation epoch** (2026-12-07): each change publishes `plugin` on the bus, and every instance re-reads the enablement then. A request also re-reads after 30 seconds, as a safety net. [ADR 0040](adr/0040-plugin-enablement.md)
- **Open pages pick up a plugin change on their next navigation** (2026-12-07): the root layout carries the epoch, and a page reloads when the epoch differs from the one it loaded. No live push reaches open pages in this release, so a change made elsewhere is shown after the next navigation.
- **Plugins react to a change through the `plugin.enable` and `plugin.disable` hook events** (2026-12-07): the SDK has no `onEnable` or `onDisable` callbacks. The events are outbox events, dispatched at least once.
- **The shared plugin runtime lives in the SDK** (2026-12-07): resolution, activation, the hook engine, server setup, the server context, registrations and plugin database provisioning are in `@tingbok/plugin-sdk/runtime`, with `/runtime/server` and `/runtime/database` (Node only) beside it, so the app and the testkit run the same code. [ADR 0041](adr/0041-plugin-runtime-and-testkit-in-the-sdk.md)
- **The testkit is `@tingbok/plugin-sdk/testing`** (2026-12-07): `createTestHost` runs plugins in one process over a real PostgreSQL. `FakeClock` is its only fake service; fake mail, printer and CalDAV services are deferred. Its database follows the repository's test rules: Testcontainers, or the `DB_*` variables when `DB_NAME` is set. [ADR 0041](adr/0041-plugin-runtime-and-testkit-in-the-sdk.md)
- **Sample plugins are test fixtures** (2026-12-07): `tests/fixtures/plugins/example-*` (`example:hello`, `example:lib` v1 and v2, `example:consumer`, `example:lang-fr`, `example:ja-only`) exist only for tests; the SDK ships no examples.
- **Unit tests load the UI without the settings form** (2026-12-07, owner): the form's confirmation dialog opens only in a browser, so a server-rendered copy can never cover it. The unit project aliases `@tingbok/plugin-sdk/ui` to `packages/plugin-sdk/src/ui/components.ts` (the index without `SettingsForm`), and the form is covered by its component tests. No coverage exception.
- **Conformance checks cover implemented features only** (2026-12-07): manifest, dependencies and their versions, database isolation, migration idempotence, permissions, event redelivery and undeclared reads. Lint suppression and quick fixes wait for P4-16 and P4-17, SEO for P7-7, the confidentiality reader for P5.
- **A plugin's server setup runs once at startup, before the job queue starts** (2026-12-07): its declared jobs are queued with it. A setup that throws, or leaves a declared action undefined, takes its plugin out of the activation on that instance, and the other plugins go on.
- **Plugins reach each other's server exports only while both run** (2026-12-07): `ctx.plugins.get` answers `undefined` for an inactive plugin, a failed one, or one outside the range the consumer declares. An explicit `version` option (`null`, `true`, `"*"` or a range) replaces the declared range.
- **`usePluginAccess()` keeps a component's access for derived values** (2026-12-07): `const access = usePluginAccess(); const other = $derived(access.get("x"));` reads after the component has initialised, where `usePlugin` cannot. The host's runtime is fixed per page, so the value follows a change on the next page load. [ADR 0040](adr/0040-plugin-enablement.md)
- **Server context services that this release does not have fail closed** (2026-12-07): `audit.write`, the storage, `access`, `protocols` and `seo` throw `PluginServiceUnavailable` when used, and `permissions.can` answers no. A plugin gets only what the host gives it.
- **Removing a plugin's data drops its schema and role and deletes its stored settings** (2026-12-07): the outbox events still pending are copied to the core outbox first, and the purge is audited (`core:plugin.purged`).
- **A plugin's migrations are copied into the build output** (2026-12-07): `build/plugin-migrations/<namespace>/<name>`, named relative to the application's root, so the image and any other checkout that runs the build find them. The build copies them after `vite build`; development and tests read the plugin's own folder.

## Hooks

- **`permission.check` handlers are synchronous** (2026-12-06): they return `false` to deny or `undefined` to defer to the rule.
- **`group.changed` carries one user's change** (2026-12-06): `{ userId, groups, added, removed }`.
- **`auth.login` is recorded by a database trigger** (2026-12-06): the sign-in outbox row is written in the same transaction (migration `auth-login-outbox`). [ADR 0030](adr/0030-transactional-outbox.md)
- **Plugins can fire their own points through `hooks.run`** (2026-12-06): a before point returns the patched payload, a resolve point its first value, a wrap point the result. [ADR 0033](adr/0033-hooks-engine.md)
- **Hook failures**: a `before` error or timeout fails the operation; a `resolve` error or timeout is logged and skipped; `deny` fails closed (2026-12-06). [ADR 0033](adr/0033-hooks-engine.md)
- **An after handler's last failure is audited** (2026-12-06): `core:hook.failed`, with the point, owner, handler name and error (500 characters at most). [ADR 0033](adr/0033-hooks-engine.md)

## Document format and syntax

- **The wiki-link `[[T-17]]` is an in-repo micromark extension** (2026-12-06): an exception to "no custom tokenizer"; the third-party packages are unmaintained and need the same round-trip checks. [ADR 0031](adr/0031-in-repo-wiki-link-extension.md)
- **Fence blocks are recognised only when exactly a registered type name or alias** (2026-12-06): any other info string stays a code node; a fence inside a list item or block quote stays code. A fence with broken front matter is still a block node of its type, carrying the error.
- **Cross-item references: exact blocks with stand-in definitions** (2026-12-06): each block is parsed with stand-in definitions for the labels it could use; its cache entry records which ones. [ADR 0034](adr/0034-split-parsing-with-stand-in-definitions.md)
- **`@name` is resolved in a separate pass, not during the parse** (2026-12-06). [ADR 0035](adr/0035-syntax-registry-and-mention-claims.md)
- **Mention providers have four tiers**: field owner, protocol providers, people registry, core user directory (2026-12-06). The people tier stays empty until `builtin:people` (P8-0). [ADR 0035](adr/0035-syntax-registry-and-mention-claims.md)
- **`mention.resolve` and `mention.suggest` collect claims by tier**, each naming its tier and provider (2026-12-06). [ADR 0035](adr/0035-syntax-registry-and-mention-claims.md)
- **The syntax registry checks each contribution as well as the pairs** (2026-12-06): a block type needs a schema; `bare` and `body` must fit; lint rule IDs follow `<pluginId>/<kebab-case>`. [ADR 0035](adr/0035-syntax-registry-and-mention-claims.md)
- **Plugin events are `<plugin>/<event>`** (2026-12-07): the outbox accepts `/<event>` after `<namespace>:<name>`, so webhooks subscribe to names such as `builtin:todos/task-done`. Plugin outboxes get the same check, and provisioning replaces the check of an outbox created before. The settings event is `<plugin>/settings.changed`. [ADR 0038](adr/0038-plugin-actions-routes-events-jobs.md)
- **Token routes wait for API tokens** (2026-12-07): a route with `auth: 'token'` admits a bearer token only once the API token subsystem (P9-5) verifies one; until then it answers 401.
- **The webhook subsystem is a stub until P9-6** (2026-12-07): `core:webhooks` acknowledges every plugin event it is subscribed to; the webhook delivery of P9-6 replaces its body and keeps its name.
- **Actions are declared in `defineServer`** (2026-12-07): `defineServer({ actions, setup })` declares each action's name and schemas, and setup defines them (a name outside the declaration is refused). The host generates the typed `pluginActions(id)` client from the declarations. This changes the plugin contract. [ADR 0038](adr/0038-plugin-actions-routes-events-jobs.md)
- **`audit: true` on an action is refused** (2026-12-07): an action cannot write the core audit log in its plugin transaction, so registering such an action fails until its audit design is decided.
- **The parse fingerprint covers the inline triggers, and the parser version is 2** (2026-12-06). Block langs and aliases are not part of it. [ADR 0035](adr/0035-syntax-registry-and-mention-claims.md)
- **A task's status is its registry identifier** (2026-12-07): the node carries `resolved`, not `x`. The checkbox character is input sugar that the serializer emits when a registered character exists; an unregistered status is kept as `{status=…}`.
- **A line with both a checkbox character and `{status=…}`:** the attribute wins (2026-12-07), and the disagreement is not an error.
- **A malformed trailing `{…}` stays text and reports `core/malformed-attributes`** (2026-12-07), a new core rule (warn, block scope) with messages in both locales. A malformed group that contains the bare word `internal` is still internal (fail closed).
- **An unregistered checkbox character** (2026-12-07) keeps the line as text and reports `core/unknown-status` from the parser; the status attribute is the fallback.
- **Task-line handlers and the line-vs-fence predicate come with the task-line parser** (2026-12-07). The serializer (P4-5) calls the predicate. Trailing `{…}` on headings (for `{internal}`) waits for P4-11.
- **A task without text or block is written with its status attribute** (2026-12-07): `- {status=resolved}`, because a checkbox needs text after it (P4-1). A task with a block or text keeps its character.
- **Attribute values take no escapes and hold only letters, digits, spaces and `,:+%#-`** (2026-12-07). Markdown reads escapes, emphasis and autolinks (`@`, `.`, `/`) in the text before the grammar sees it; a value that needs them is not writable, and the line-vs-fence predicate keeps it out of a line. IDs hold letters, digits and `-`. The parser version is 3 (2026-12-07), since the statuses are identifiers now.
- **The serializer for task lines is `remark-stringify`** (2026-12-07), the stack pin of the syntax engine, as a development dependency. Its `handlers` option takes the task handlers; its `extensions` option is not offered there.
- **The serializer writes the short block form whenever it is unambiguous, and strict otherwise** (2026-12-07). Short is unambiguous for a body-less `bare: 'yaml'` block, or a `bare: 'markdown'` block with no front matter; strict is the fallback.
- **The strict/short choice is a `serialize` call option only, with no instance setting** (2026-12-07), so every instance writes the same canonical text for the same document.
- **A task that does not fit on one line stays a list item until the `todo` fence exists** (2026-12-07): its attribute block stays on the first line and its children follow, so it parses back unchanged. The serializer switches such tasks to the `todo` fence when builtin:todos (P8-5) registers that type; documents written before then are rewritten on their next edit.

- **The meeting type is not stored in the Markdown** (2026-12-07, owner): a protocol's type is a property of the protocol and cannot change, so `type` is no longer a front-matter core key. The front-matter schema is compiled for the type the caller passes. A `type:` line in an existing text is an unknown-key warning and is preserved, and a declared field may not be named `type`.
- **Declared fields come from injected type definitions** (2026-12-07): the front-matter module takes each meeting type's short name and declared fields from its caller. The `meeting_type` table gets no short name or field columns before the protocol tables (P6-3).
- **Person fields take handles as text** (2026-12-07): `person` and `persons` check the handle form only. Whether the person exists waits for the people registry (P8-0, open question Q20).
- **A declared field's `default` is a form value only** (2026-12-07): reading never fills a missing key, so the stored text and its parse stay the same.
- **A declared field that clashes with a core key, a plugin claim or another declared field rejects the type** (2026-12-07): compiling its schema fails with one named error that lists every clash.
- **The lint engine registers every core rule but detects only the rules whose input exists** (2026-12-07, owner): the catalogue checks all 36 rules, and the rules that need data from later tasks are emitted by those tasks.
- **The lint pipeline ends with a suppression stage that is the identity until P4-16** (2026-12-07, owner), so the pipeline shape is fixed in P4-7 and nothing is suppressed before P4-16.
- **`LintContext` declares directory, attendees and earlier occurrences with empty defaults** (2026-12-07, owner). The data tasks (P8-0, P6-3) fill them in without changing the type's shape.
- **The shorthand expander takes the clock through `ExpandContext.now`** (2026-12-08, owner): `expand()` stays pure, and `fri`, `today` and `+1w` resolve from `now` in the context's time zone. [ADR 0046](adr/0046-shorthand-expansion.md)
- **A weekday word means the next such day strictly after today** (2026-12-08, owner): on a Friday, `due:fri` is the Friday a week later.
- **Relative dates use `d`, `w` and `m`** (2026-12-08, owner): `+<n>m` is calendar months, clamped to the end of the month, on date fields only.
- **`12.12.` reads in the locale's day and month order** (2026-12-08, owner): day first in `de`, month first in `en`. The year is the next such date on or after today.
- **A plugin names the field of `@name` and the datetime field a time token completes** (2026-12-08, owner): the abbreviation declares `mention` and `timeField`. [ADR 0046](adr/0046-shorthand-expansion.md)
- **The golden tests of the four examples use test-only types** (2026-12-08, owner) until the built-in todos, motions and meetings exist (P6, P8).
- **The datetime codec accepts the document's form** (2026-12-08, owner): `vPlainDateTime` reads `2026-12-12T18:00` and `2026-12-12 18:00` alike, so a plugin's datetime field validates the text the front matter holds. The codec's test that rejected the space form now accepts it. [ADR 0046](adr/0046-shorthand-expansion.md)

## Previously resolved

The owner decided these before implementation started. They are repeated here so that this file is the complete record.

- **Q1, name and licence:** the app is called Tingbok (identifier `tingbok`). The licence will be decided later. Until then the repository has no `LICENSE` file, no licence field and no licence headers.
- **Q2, binary storage of the collaboration log:** the Yjs update log and document states are stored as binary (`bytea`). The rule that file data never goes into the database is about uploaded files only.
- **Q3, Yjs version:** Yjs 14 is used, with authorship attribution through its IdMap/attribution manager.
- **Q4, permissions:** the v1 permission matrix uses four levels: `public`, `internal`, `editorial` and `manage`. An empty `public` list means every authenticated user. `GROUPS_REFRESH_INTERVAL_SECONDS` defaults to 300 and `GROUPS_MAX_AGE_SECONDS` to 3600 (raised to 86400 on 2026-12-03, see "Groups are kept fresh by a background refresh").
- **Q5, groups claim:** the OIDC groups claim is `groups`. Keycloak is the reference provider, documented and covered by a scheduled Keycloak test. The implementation stays generic OIDC.
- **Q7, attachment limits:** attachment limits are admin settings. The defaults are 25 MB per file, and documents, images and archives as the allowed types.
- **Q9, changelog:** the changelog is English only. It is kept in `CHANGELOG.md` and published as GitHub Release notes. There is no changelog page and no in-app display.
- **Rate limiting:** better-auth rate limiting uses `rateLimit.storage: "database"`, so the limits hold across several instances.
- **Q15, plugin SDK distribution:** the plugin SDK is not published to a package registry in v1. It stays packageable (CI job `sdk:pack-smoke`), and its tarball is attached to every GitHub Release.
- **Hosting:** the project lives on GitHub. GitHub Actions runs CI and releases, images go to GHCR, and release notes and assets (SBOM, packed SDK) go to GitHub Releases. Release flows authenticate with a fine-grained personal access token, `RELEASE_TOKEN`.
- **Internationalisation:**
  - An in-repo MessageFormat 2 compiler is used instead of Paraglide.
  - Every locale that any string exists in is selectable, and its coverage is shown.
  - Plugins may translate messages they do not own. The most recently enabled plugin wins.
  - The fallback order is: the locale, its parent locales, `en`, `de`, then the alphabetically first locale.
  - Core and built-in plugins stay complete in `en` and `de`.
  - `I18nKey` is a message reference.
  - Per-locale loading is built in Phase 1 right after the basic compiler.
- **Q29, search:**
  - `builtin:search` is part of v1 and uses a push model: providers push entries to it, and it never knows their kinds.
  - Text in internal scopes is indexed as a separate internal entry per source and is found only by readers allowed to read it.
  - The text-search language is a meeting type setting, defaulting to the instance locale.
  - Anonymous visitors may search the public version of published protocols whose type allows anonymous reading.
  - Protocols are indexed in every status from their current text. Plugins read protocol content through the core `ctx.protocols` reader.
  - People and people groups (display name and handle) are findable by every signed-in user.
  - People, todos, motions and attachment file names are indexed in v1.
- **Q30, SEO:**
  - Meta tags, Open Graph and JSON-LD are core features, always emitted on public pages.
  - `noindex` resolves protocol → meeting type → instance (`SEO_NOINDEX`: optional, unset means indexable). The most specific explicit value (`index` or `noindex`) wins, and plugins may override the result in either direction.
  - The protocol level is a protocol setting, not part of the Markdown. Editorial users can change it at any time, including after publishing.
  - `noindex` also covers the protocol's PDF and public attachments (`X-Robots-Tag`) and removes the protocol from `sitemap.xml`. It does not remove the protocol from the anonymous in-app search.
  - Site name, description and share image are admin instance settings.
  - `robots.txt` and `sitemap.xml` are generated.
  - JSON-LD is a `Report` about an `Event` within a `CreativeWorkSeries`, plus `BreadcrumbList`, `WebSite` and `Organization`.
  - The page description is generated from metadata and public agenda titles, never from body text.
  - Private responses are always `noindex, nofollow`.

## Still open

The open questions, with their options and recommendations, are in [`docs/open-questions.md`](open-questions.md).

## Plugin CLI (P3-15)

- 2026-12-08: The SDK's version is kept in lockstep with the app version: the release step writes the app version into `packages/plugin-sdk/package.json`, so `<app>` and `<sdk>` in the tarball URL are the same and `check --host` compares a plugin's `apiVersion` with the host's SDK version.
- 2026-12-08: A folder is inside a host checkout when it or one of its ancestors contains `plugins.config.ts`. `tingbok-plugin new` refuses such a folder; `check --host` takes the host from that marker.
- 2026-12-08: `tingbok-plugin new <namespace>:<name>` takes the full plugin id and writes the folder `<name>`; `builtin` is refused.
- 2026-12-08: `tingbok-plugin check --host <path>` runs the host's `plugin-versions` tooling on the plugin folder (`scripts/plugin-versions.ts --plugin <folder>`). The host has the message compiler, so the packed SDK does not carry one; the host compiles the folder's messages into its generated catalogue and checks the manifest's `apiVersion` against its SDK version and the public-API snapshot.
- 2026-12-08: `tingbok-plugin check --host` compares an external plugin's public API with the newest release tag `vX.Y.Z` of the plugin's own repository, or with the commit in `BASE`. Without such a commit the plugin counts as new.
- 2026-12-08: An `npm:` plugin must publish an `npm-shrinkwrap.json` (npm never publishes `package-lock.json`); a git plugin still needs its committed `package-lock.json`.
- **Third-party plugins start disabled** (2026-12-08): the first start of a new database enables the `builtin:` plugins only; every other plugin waits for an administrator, in production and in development.
- **The plugin admin reports an enable or disable through its URL** (2026-12-08): the change reloads the page, so both forms redirect to `/admin/plugins?enabled=<id>` or `?disabled=<id>` (with `also=` per plugin that followed), and the server renders the message. [ADR 0040](adr/0040-plugin-enablement.md)
- **Remove data is offered only while the plugin's schema exists** (2026-12-08): a purge without a schema does nothing. The enablement row is kept. [ADR 0040](adr/0040-plugin-enablement.md)

## Structured edits and ID assignment (P4-9)

- **Entries of a front-matter list: the owner's `assign` decides** (2026-12-08, owner): the binding stays `attendees[*]`; the ID pass offers each object entry without an `id` to the owning namespace, and the owner returns no ID for an entry that is not its kind (a person entry gets none). [ADR 0047](adr/0047-structured-edits-and-id-assignment.md)
- **Task lines have an owner through `identity.taskLines`** (2026-12-08, owner): a namespace that sets the flag owns every task line without an `{#id}`, since core owns the status characters. The todo plugin sets it (P8-5). [ADR 0047](adr/0047-structured-edits-and-id-assignment.md)

## Internal parts (P4-11)

- **Quoted attribute values may hold punctuation** (2026-12-09, owner): a quoted value may hold any character except `"`, `{`, `}`, `\`, `&`, `<`, `>`, `*`, `_`, a backtick, `[`, `]`, `~`, `|`, `@` and line breaks, so a title can be plain text such as `title="Budget 2026. Really?"`. Bare values keep the P4-4 grammar.
- **Every list item and heading reads its trailing block** (2026-12-09, owner): `{…}` at the end of any list item's first line and of any heading is read as attributes, also without a status. `\{` keeps the braces as literal text (`- Use \{placeholder}`). A list item with a `status` attribute stays a task line (P4-4). Only the first paragraph of a list item carries its block.
- **A title over 200 characters is an error** (2026-12-09, owner): `core/schema-invalid` (error, blocks publishing) for a `title` attribute or an `internal` fence title that is longer than 200 characters or spans lines. The title is never cut.
- **Facts the later tasks rely on** (2026-12-09): a bodyless `internal` fence whose only key is a valid `title` is a public placeholder, so redaction is idempotent; a list-item scope is replaced from the start of its line, so the list ends at the placeholder; the canonical attribute order is ID, values, then flags (P4-4), so a rewritten `{internal title="x"}` is written `{title="x" internal}`; the spec's written forms parse as they are; a malformed group that names `internal` keeps its text and gets no public title and no escape; an `internal` fence nested in a list stays code but is an internal part; `core/redundant-internal` is a document rule; `markAccess` runs on every parse and on the combined tree.
- **Not yet in this task:** the placeholder's rendering (the preview and PDF blocks), `readProtocolText` and the `has_internal` and agenda columns of the protocol tables (P6-3), and the nesting rules (P4-12).

## Fixtures corpus and lint command (P4-10)

- **The corpus uses test-only types until the built-in plugins exist** (2026-12-08, owner): the protocols in `tests/fixtures/protocols/` use test-only meeting, motion and raw block types (as the golden tests of P4-8 do). The corpus is revisited when the built-in todo, motion and meeting plugins land (P6, P8).
- **Canonical fixtures round-trip byte for byte** (2026-12-08, owner): the `realistic/` and `pathological/` folders must serialise back to the same text. `variants/` holds non-canonical spellings (CRLF, `*` bullets, tilde fences, explicit empty front matter, a status attribute, an unknown checkbox character): one serialisation must reach a fixed point, and the diagnostics must not change.
- **Lint exit codes follow the severity** (2026-12-08, owner): 0 when no unsuppressed `error` or `critical` diagnostic is reported (`info` and `warn` do not block publishing), 1 when one is, 2 for a usage or read error.
- **The lint command knows the core syntax only** (2026-12-08, owner): a plugin's fence is reported as `core/unknown-block`. `--meeting-type <file.json>` gives the meeting type for the front-matter check; without it the check is skipped. Output: one line per diagnostic, or one JSON object with `--json`.
- **The command renders messages in English through the generated modules** (2026-12-08): `npm run cli` runs `i18n:gen` first, and `scripts/cli.ts` loads the command through Vite's module runner, because Node's type stripping rejects the message runtime's parameter properties (as the other build scripts do).
- **An unknown checkbox character is not canonical** (2026-12-08): the serialiser escapes `- [*]` as `- \[\*]`, so the form is kept in `variants/`; the `core/unknown-status` diagnostic survives the round-trip.

## Nesting rules (P4-12)

- **An internal scope inside an internal scope is redundant, not nested** (2026-12-09, owner): the nesting rules exempt `core/internal` inside `core/internal`, so it stays `core/redundant-internal` (info) and does not block publishing, as P4-11 and the corpus expect. Read literally, the nesting rule would make it a critical `core/nesting`; the owner chose the redundant reading.
- **Facts the later tasks rely on** (2026-12-09): a task line takes the kind of the plugin that owns task lines, so that plugin must declare a block type (the registry refuses one without); a flagged heading covers the siblings after it up to the next heading of its level, and a node there is nested in that internal scope; a structured edit that creates a nesting violation throws `NestingRefusedError` before anything is written, while a violation the text already had does not refuse an edit that leaves it as it is; the registry records a pair that one side allows and the other denies as a conflict (deny wins), and the registry itself does not log it; indexing skips nodes with a `core/nesting` diagnostic, but no indexing exists yet (P6).

## Images and attachments (P4-13)

- **Raw HTML images get the alternative-text check too** (2026-12-09, owner): an `<img>` without alternative text, or with only whitespace, raises `core/image-alt` as a Markdown image does. Its source gets the same checks as a Markdown image.
- **Reference-style images are checked through their definition** (2026-12-09, owner): `![alt][label]` takes the URL of the first definition of its label, so an external URL cannot pass the rule through a definition. A label without a definition is plain text and is not checked.
- **Facts the later tasks rely on** (2026-12-09): `LintContext.attachments` takes each protocol attachment's name, access and media type. An image is embeddable only as PNG, JPEG, GIF or WebP (media type parameters and letter case ignored), so SVG is reported. A source with a colon, a backslash, a `/`, a `..` or an empty name is external; a source with invalid percent-encoding is matched as written. Whitespace-only alternative text counts as missing. A raw `<img>` is read for `src` and `alt` only, not `srcset`.
- **The lint command and the corpus have no attachment list yet** (2026-12-09): every image in a file linted by `npm run cli` names an unknown attachment and is critical until the command can be given attachments (not decided). The corpus gives two public pictures (`heating-plan.png`, `routes.png`); `plan.png` is left unknown on purpose, so `pathological/image-without-alt.md` covers `core/image-attachment`.
- **README env tables on a docs branch without a task ID** (2026-12-09, owner): the README environment-variable tables go out on `docs/readme-env-variables`, with a plain commit message instead of the `P<phase>-<n>:` prefix; the pull request is merged once its checks are green.

## Suppression parser (P4-15)

- **Rule IDs may be bare attribute values** (2026-12-09, owner): a bare value holds `/` as well (letters, digits, `,:+%#/-`), so `{lint-ignore=core/image-alt,core/unknown-id}` reads as the spec writes it. This amends the 2026-12-07 attribute decision; input that was malformed before becomes valid, and nothing valid changes.
- **A scope reason follows the attribute grammar** (2026-12-09, owner): a `reason` in `{…}` takes no escapes, and no quote, backslash, Markdown marker, bracket or pipe character. A reason that needs them goes into an instance comment, which accepts `\"` and `\\` and any text but a line break.
- **Facts the later tasks rely on** (2026-12-09): suppression comments stay in the tree as inline `html` nodes, so the serializer writes them back where they were; `isSuppressionNode` marks them, and the title, image and lint code skip them. A renderer, the search text and the agenda must skip them too (P5, P6). `readSuppressions(tree, source)` returns every suppression, valid or malformed, with its form (`instance`, `scope` or `key`), its line, its node and its read; the suppression pass (P4-16) turns them into diagnostics and emits no diagnostic before that. The trailing block of a line sits before its trailing comments, and the serializer writes a space before them. A block's `lint-ignore` key is removed from the block's data and kept in its YAML Document, so it is written back and the schema never sees it; a front matter that does not read gives no suppressions. A comment that is not at the end of a line with text before it is malformed (`placement`), so a comment in a multi-line paragraph counts for the line it ends. A YAML end-of-line comment above a block list counts on the key's line; a comment on its own line is malformed.

## Suppression pass (P4-16)

- **A disabled plugin's rules are read from its bundled manifest** (2026-12-09, owner): the suppression pass knows the rule IDs, aliases and levels of disabled bundled plugins from `syntax.lintRules` in their manifests, which the build already loads. A suppression that names such a rule is not unknown: the rule cannot fire, so the suppression is reported as unused. No plugin contract change.
- **An error without a reason keeps its own message** (2026-12-09, owner): the error is not suppressed and keeps its message. A `core/malformed-suppression` warning at the comment says that ignoring it needs a reason.
- **Valid rules of a suppression still apply when another rule ID is unknown** (2026-12-09, owner): the unknown ID gets `core/unknown-rule-id`; only a grammar error makes the whole suppression malformed.
- **Facts the later tasks rely on** (2026-12-09): the bundled manifests declare lint rules in `syntax.lintRules`, so `virtual:plugins/manifests` is the source for disabled plugins. The question that led to the first decision wrongly said the manifests carry no rule IDs.
- **Facts the later tasks rely on** (2026-12-09): a suppressed diagnostic stays in the lint result with its `suppression` field, so editors dim it and the publish gate reads only unsuppressed errors. The pass anchors its own diagnostics on the whole line of the suppression. A scope of a level-2 heading is `agenda-item`, of a deeper heading or item `node`, of a block key `block`. Public-version diagnostics come from `lintPublicVersion`, and the diagnostics of a reader without internal access must use it.

## Bridge spike (P5-1)

- **The bridge's visual model is Tiptap's headless schema and ProseMirror state** (2026-12-09, owner): the spike builds its schema from Tiptap extensions (`getSchema`) and keeps the state without a view, as the project decided for the visual editor (Tiptap on ProseMirror). `@tiptap/core` and `@tiptap/pm` are devDependencies, since Vite bundles them.
- **The convergence fuzz test runs in `npm test`** (2026-12-09, owner): `tests/collab/` joins the unit Vitest project, so the 10 000 seeded runs are part of `npm test` and `npm run verify`, provided they fit the run time (see the open question on run time in the task's notes).
- **Convergence is checked after state-vector anti-entropy** (2026-12-09, owner): the fuzz network makes every pair of clients exchange their state vectors after the drain, as the Yjs sync protocol does on connect and reconnect. Yjs 14 rc.30 loses updates that arrive out of order and never gets them back without such an exchange (plain Yjs shows it, without the bridge). The collaboration server must run sync steps 1 and 2 on every connection and reconnect (ADR 0048).
- **The 10 000 seeded runs are a nightly job** (2026-12-09, owner): `npm run test:fuzz` runs them, with the workflow `fuzz-nightly.yml`; `npm test` and `verify` run 500 seeds (about 8 s). A full run costs about 14 CPU-minutes here.
- **Facts the later tasks rely on** (2026-12-09): the view is `projectDocument(text)` at all times (`src/lib/editor/bridge/projection.ts`); a visual edit writes only the blocks it changed, and writes nothing when the Markdown is unchanged (a heading's leading spaces are not text); the bridge re-projects the whole text per change, and per-block re-parsing is left to the editors (ADR 0048).

## Quick fixes (P4-21)

- **Quick fixes receive the public context, extended** (2026-12-09, owner): `QuickFixContext` (SDK) gains the lint data (directory, attendees, earlier occurrences, attachments) and the vocabulary the core fixes choose from (front-matter keys, statuses, bare flags, block kinds, motion categories, nesting), so core and plugin fixes receive the same type. This changes the plugin contract: the SDK's API snapshot and version are bumped.
- **A relative reminder counts from drafted_at, or from now** (2026-12-09, owner): "Replace with <date and time>" for a relative `remind` takes `drafted_at` plus the offset when the protocol has a draft instant, and the instant of the click otherwise. The rule's text says "now", and the todo rules count a relative reminder from the draft moment, so the draft instant is used where it exists and the click otherwise.
- **Facts the later tasks rely on** (2026-12-09): `applyQuickFix` (`src/lib/syntax/quickfix.ts`) is the host's apply path: a fix's `apply` must mark every node it changes and each of their ancestors with `markRewritten`, or the serializer copies the old bytes and the fix changes nothing; the testkit's apply check (P4-17) catches a fix that does not remove its diagnostic.
- **Fix labels are message references** (2026-12-09, owner): a `QuickFix` label is `{ key, inputs }` (SDK type `QuickFixLabel`), rendered by the host in the reader's locale, as diagnostics already carry a key and inputs. Fixes stay pure and locale-free. Core fixes return the same shape without casts.
- **Moves out of an H3 or H4 scope go right before the heading** (2026-12-09, owner): the root child that holds the node moves to just above the outermost internal H3/H4 heading whose scope holds it, so it leaves the scope. The root child is the unit so that a task list moves whole and is never split. No move is offered for an H2 scope, because the node would move into the next agenda item. The position "after the last block of the section" that was first put to the owner would keep the node inside the scope, so it was not used.
- **Facts for the SDK contract** (2026-12-09): there are no built-in plugins yet, so `plugin:api` and `plugin:versions` have no snapshot to write or check, and the SDK package is at the placeholder version `0.0.0`. The label change therefore bumped nothing; the bump described in the first bullet above does not apply to the current tooling.

## Meeting type and protocol schema (P6-1)

- **The migration adds every meeting type column** (2026-12-09, owner): `meeting_type` gets name, short name, indexing, recurrence, default start time and duration, agenda, fields and rules, and the protocol, agenda item, attachment, export and rule run tables are added with it. This supersedes the 2026-12-07 line that the short name and field columns wait for P6-3.
- **Name and short name are NOT NULL from the start** (2026-12-09, owner): they are added without a default, so a database that already holds a meeting type cannot be upgraded until that type has a name. This departs from the expand-only rule of the `add-migration` skill, which allows only nullable or defaulted columns in a release. Nothing has been released, so only development databases with test meeting types are affected.
- **No template column until P7** (2026-12-09, owner): PDF templates are stored in the database (§10.5), and no table for them exists before P7, so P6-1 adds no `template_id`.
- **`compiled_up_to_id` is a plain uuid** (2026-12-09, owner): it has no foreign key until `document_update` exists (P5-3), which adds it.
- **Facts the later tasks rely on** (2026-12-09): a meeting type with protocols cannot be deleted (the foreign key restricts it); deleting a protocol removes its agenda items, attachments, exports and rule runs, but leaves the stored files for the cleanup job; `meeting_type.default_start_time` and `default_duration` are read as `Temporal.PlainTime` and `Temporal.Duration` through the new column types in `src/lib/server/db/types.ts`.

## Persistence (P5-3)

- **`compiled_up_to_id` becomes a bigint with no foreign key** (2026-12-09, owner): it refers to a `document_update` id, which is a bigserial. A foreign key would block compaction, which deletes the updates up to N, so the column has none; the watermark that survives compaction is `document_state.up_to_id`. This replaces the 2026-12-09 line that the column is a uuid with a foreign key from P5-3, and the column is changed by the P5-3 migration.
- **Attribution is recorded through a seam until P5-4** (2026-12-09, owner): P5-3 writes the update and its bus message in one transaction and calls a recording function that P5-4 implements. The `document_attribution` table, `blame()` and the blame checks of P5-3's row move to P5-4.
- **Compaction runs by size, and no automatic versions exist yet** (2026-12-09, owner): once a protocol's update log holds 500 or more updates, a keyed compaction job for that protocol is queued (no timer). `auto` versions are not written in P5-3; publishing and named saves write versions in later tasks.

## Collaboration server (P5-2)

- **Groups are checked on every heartbeat once the snapshot is older than the refresh interval minus one heartbeat** (2026-12-10, owner): the collaboration connection beats every 10 s and refreshes its groups at a beat when the snapshot is more than `GROUPS_REFRESH_INTERVAL_SECONDS` minus 10 s old. A removed group closes the connection within one refresh interval. For refresh intervals of 10 s or less, every beat refreshes, so the bound becomes one heartbeat (10 s).
- **Collaboration limits are code constants, not settings** (2026-12-10, owner): 1 MiB per update, 16 MiB per room, 50 messages per second per connection, 3000 messages per user per 60 s window (shared through `rate_limit_bucket`), 2 awareness updates per second and 4 KiB per awareness update, heartbeat 10 s. They live in `src/lib/server/collab/limits.ts`; changing one is a release.
- **Attribution is a no-op until P5-4** (2026-12-10, owner): the collaboration server passes a recorder that writes nothing. `document_attribution` and `blame()` come with P5-4, which fills them from the `document_update` rows (each has its author's user id and actor kind).

## Attribution store (P5-4)

- **No backfill of attribution** (2026-12-10, owner): updates appended before P5-4 have no `document_attribution` row. Their text blames as unattributed; no startup or migration step decodes the existing log.
- **Blame covers the current text only** (2026-12-10, owner): `blame()` answers for the current document, and it survives compaction because attribution rows outlive the merged updates. Blame at an earlier version (ADR 0008) is deferred to the history task, since compaction and Yjs garbage collection remove the deleted text an earlier version would need. ADR 0008 is amended to say so.
- **Facts the later tasks rely on** (2026-12-10): `document_attribution` has one row per `document_update` id (no foreign key to the log, because compaction deletes the log rows); it stores the inserted and deleted id sets, encoded with Yjs. Blame takes the first update that inserted an id, so a client that resends ids already in the document cannot take them over. The author is the connection's user, never the client ID.

## Recurrence (P6-2)

- **Recurrence rules are expanded by `rrule-temporal`, behind a validating wrapper** (2026-12-10, owner): `rrule-temporal` 2.3.1 is a development dependency, imported only by `src/lib/time/recurrence.ts`, which restricts it to the recurrence subset and validates every stored rule first. [ADR 0049](adr/0049-recurrence-with-rrule-temporal.md)
- **The library gets a global Temporal only when none is native** (2026-12-10, owner): the library reads the global `Temporal` object. `recurrence.ts` sets `globalThis.Temporal` to the accessor's polyfill only when the runtime has no native global, and never replaces a native one.
- **Interval weeks count from dtstart's week** (2026-12-10, owner): `INTERVAL=n` counts whole weeks from the Monday of `dtstart`'s week (RFC 5545), not ISO week-number parity, which would leave gaps at year boundaries.
- **Exclusions are stored apart from the rule** (2026-12-10, owner): the stored form is `{ rrule, dtstart, exdates }`. `rrule` is exactly the rule string the library expands; `exdates` lists date-times in `dtstart`'s form, each at `dtstart`'s time, and may be absent. This replaces the earlier decision to put `EXDATE=` inside the rule string.
- **COUNT counts the rule's own occurrences** (2026-12-10, owner): an excluded occurrence still uses up COUNT (RFC 5545).
- **The builder edits the four patterns and the end** (2026-12-10, owner): weekly or monthly, interval, weekdays (ordinal for monthly), start, and UNTIL or COUNT. BYSETPOS and exclusions are supported by the stored form and the library but are not editable in the UI.
- **Negative ordinals are allowed** (2026-12-10, owner): `-1FR` (last Friday) and `-5` to `-1` are valid; the builder offers "last" as well as first to fifth.
- **BYDAY is optional** (2026-12-10, owner): a weekly rule without BYDAY uses dtstart's weekday; a monthly rule without BYDAY uses dtstart's day of the month, skipping months that lack it. The builder always writes BYDAY.
- **The builder's preview shows the first five occurrences from dtstart** (2026-12-10, owner).
- **UNTIL is a date** (2026-12-10, owner): the stored rule takes `UNTIL=YYYYMMDD`, inclusive of the whole day. rrule-temporal rejects a floating date-time UNTIL for a UTC start, so the validator rejects date-time UNTIL values; the builder offers a date only.
- **Free text in the Combobox is opt-in** (2026-12-10, owner): the SDK `Combobox` gets an optional `allowNew` prop, so a typed name that is not an option can be chosen; the access lists use it, because a group may not have been seen in any sign-in yet, and the editor warns about such groups. The prop is additive, so no version bump is needed for the plugin API snapshot, which covers server contracts, not UI components.

## Access enforcement (P6-9)

- **The plugin confidentiality check drives public surfaces** (2026-12-11, owner): the testkit host can serve `ctx.protocols` from fixed protocols (`createTestHost({ protocols })`), and `conformanceChecks` calls the handlers of routes with `auth: "public"` and of routes and actions needing only `core:protocol.read` as an anonymous actor, failing when the marker of the internal part is returned. Routes needing more than public read are not driven, because their permission is the plugin's gate.

- **P6-9 is built before the protocol view and attachments** (2026-12-11, owner): the task covers the read paths that exist at this point (collaboration room admission and attribution). The protocol view (P6-4) and attachments (P6-6) call `readProtocolText` and extend the route inventory when they land.
- **The confidentiality suite and the route inventory cover existing paths only** (2026-12-11, owner): `readProtocolText`, the plugin protocol reader, collaboration admission and `blame()`. The server-rendered public view stays in P6-4.
- **Text reads move into protocol-access** (2026-12-11, owner): the reads of `document_state`, `document_version` and `published_markdown` move into `src/lib/server/protocol-access/`, and the collaboration store calls the module's loader. The lint rule then has no exception. The update log (`document_update`) stays in the collaboration store, which is the write path.
- **Facts the later tasks rely on** (2026-12-11): the protocol's text is the Yjs text named `source` (`SOURCE_TEXT`); `readProtocolText` is the only reader of it outside the room, and `attributionOf` the only gated reader of attribution. A refusal is `raise("forbidden")`, which needs a request locale (tests call `useLocale`). A frozen copy (`published_markdown` and `published_markdown_public`) is read only while the status is `publishing` or `published`; the database requires both public and internal copies for `published`.
- **A plugin's actor is checked fail-closed** (2026-12-11): `ctx.access.canReadInternal` accepts users with a current snapshot and anonymous visitors. Tokens, the system actor and unknown kinds get `false`, so a plugin cannot obtain internal read by naming an actor kind it does not hold. `ctx.protocols.readText` runs as the system actor and returns the full text for `version: "internal"`; the plugin filters for readers without internal read.
- **A planned protocol's date comes from its slug** (2026-12-11): the protocol's date in `ctx.protocols.get` is its start from the front matter once the indexer has written it, and the date in the slug while it is planned. Nothing else in the row carries a date before that.
- **The route inventory lists every route file and remote function** (2026-12-11): `tests/confidentiality/inventory.ts` gives each one its return kind (none, metadata, text, plugin) and its gate. A new route file fails `inventory.test.ts` until it has an entry; a text route must be a test-only route or name `readProtocolText`.

## Source editor (P5-5)

- **The source editor binds Yjs 14 with `@y/codemirror`, not `y-codemirror.next`** (2026-12-11, owner): the row's package needs Yjs 13 and cannot be used with the pinned `@y/y`. `@y/codemirror` 0.0.0-4 (pinned in ADR 0001) is the binding, with `@codemirror/view` and `@codemirror/state` as development dependencies.
- **Autocomplete ships its registries now and its people and tag sources later** (2026-12-11, owner): block-type names, shorthand types and `[[ID]]` come from the existing registries. `@person` and `#tag` go through an autocomplete source hook that returns nothing until the people and tag sources exist.
- **Heading folding stays in P5-12** (2026-12-11, owner): P5-5 has no folding, although §7.3 lists it.
- **The source editor runs on a test-only route until P6-4** (2026-12-11, owner): the route lives under `src/routes/(test)/`, and the co-edit test starts two app instances on one database and opens one browser on each. P6-4 adds the real protocol page.

## Visual editor (P5-7)

- **The fuzz runs headless on the state in Node, and through a real Tiptap editor in the browser** (2026-12-11, owner): a Tiptap `Editor` needs a window, so the Node fuzz (`tests/collab/`, 500 seeds in `npm test`, 10 000 nightly) keeps running the Tiptap schema and ProseMirror state, and a smaller seeded run goes through a mounted Tiptap editor in Chromium. No DOM emulation is added as a dependency. [ADR 0050](adr/0050-visual-model-per-block-type.md)
- **The visual model has one node per registered block type** (2026-12-11, owner): the schema is generated from the syntax registry, as the visual editor requirements state. `rawBlock` stays for blocks with no registered type and for invalid blocks. This amends the node set of [ADR 0048](adr/0048-visual-source-bridge.md); the invariant that the view equals the projection of the text stays.
- **The row's unbuilt dependencies are built as mechanisms now** (2026-12-11, owner): the Insert menu and the internal-part rule work for any registered type, and the Motion, Meeting and Calendar inserts are tested with test-only types of those names until their plugins exist (P8, P9). The node view's form is generated from the block's schema; P5-8 reuses it for the front matter.

## Collapsing agenda items and subheadings (P5-12)

- **The preview wires the fold state in P5-9** (2026-12-11, owner): P5-12 builds the page-level fold store and applies it to the visual and source editors. The preview pane does not exist yet (P5-9 is open), so it reads the same store when P5-9 is built; the preview's folding is part of P5-9's acceptance, not P5-12's.
- **The planned default is unit-tested now, its page-load journey waits for P6-4** (2026-12-11, owner): the rule "every H2 of a `planned` protocol starts collapsed" is a pure function of the protocol's status, tested in unit tests. The e2e journey on a planned protocol page and the no-JavaScript `<details>` view belong to the protocol page (P6-4), which does not exist yet.
- **Collapse all and expand all use Ctrl/Cmd+Alt+[ and Ctrl/Cmd+Alt+]** (2026-12-11, owner): the shortcuts are documented in the editor guide (§10.8 of the spec). Cmd is used on macOS, where Option+[ types a character.

## Undo and redo (P5-6)

- **One undo stack per editing session** (2026-12-11, owner): both editors and the visual bridge share one `Y.UndoManager` per session, which tracks the session's origin and the source binding's origin, so Mod-Z undoes either editor's edits. [ADR 0051](adr/0051-undo-per-editing-session.md)
- **The source binding's origin is the library's, not the session's** (2026-12-11, owner): `@y/codemirror` writes source edits with an origin of its own, so the session's origin cannot cover them. The binding adds its origin to the shared manager while the editor exists and removes it on destroy.
- **The capture timeout is 500 ms by default** (2026-12-11, owner): a burst of typing within half a second undoes as one step. It is an option of the session's undo factory, not an environment variable, because the editors run in the browser. Deterministic tests pass 0.
- **System edits are never undoable** (2026-12-11, owner): ID assignment writes with `SYSTEM_ORIGIN`, which the session does not track, and `assignIds` takes no origin argument.

## Front-matter form (P5-8)

- **The protocol's front matter is a form node of the visual model** (2026-12-11, owner): the top-level YAML of a protocol becomes a `protocolFrontMatter` node, rendered as the generated form, instead of a raw block. This amends the node set of ADR 0048 and ADR 0050 the same way P5-7 did. [ADR 0052](adr/0052-front-matter-form-and-structured-edits.md)
- **Every front-matter form writes through `applyStructuredEdit()`** (2026-12-11, owner): the protocol's form and the forms of the block types share one generated component and one write path, so the YAML comments and the key order survive every edit. The block forms of P5-7 no longer write back a fresh `stringify` of their data.

## List item offsets (found while doing P5-9)

- **The wrong list item offsets are fitted in our code, not upgraded away** (2026-12-11, owner: separate pull request, option 1): the defect is in `mdast-util-from-markdown` 2.1.0 (under `remark-parse` 11.0.0), not carriage-return specific; it affects any list item ending with an unclosed fence before a sibling item. Workaround: a position-only fit in `src/lib/syntax/positions.ts`, documented in `docs/dependencies.md`. Removed once a fixed release is verified.

## Unclosed internal fences (2026-12-11)

- **An internal fence inside a list item or a block quote that is cut short runs to the end of the text** (2026-12-11): the public version used to show everything after such a fence, because the parser ends the fence with its container and an empty body counted as a placeholder. This implements the rule the document format already states (an unterminated `internal` fence runs to the end). Code: `markUnclosedFences` and `firstUnclosedOffset` in `src/lib/syntax/internal.ts`, and the redaction in `src/lib/syntax/access.ts`. `PARSER_VERSION` is "5", so cached parses are rebuilt.

## Preview pane and layout (P5-9)

- **The preview renders with remark-rehype and a sanitiser** (2026-12-11, owner): the preview and the PDF HTML of P7-1 share one renderer. `remark-rehype`, `rehype-sanitize` and `rehype-stringify` are development dependencies, each with a line in `docs/dependencies.md`; the output is sanitised before it is inserted.
- **The layout is a per-user setting in a generic `user_setting` table** (2026-12-11, owner): one row per user and key, with a JSON value checked by Valibot and a version counter. The protocol layout is its first key; other per-user settings can reuse the table. Not stored in localStorage, because SPEC 7.1 calls it a user setting.
- **The pane bar holds the controls, with no pane menu yet** (2026-12-11, owner): one bar above the panes holds the layout switcher, View as public, Collapse all and Expand all. It is a group of controls (a native select and buttons, each reached with Tab), not an ARIA toolbar: the select keeps its arrow keys. The per-pane menu of SPEC 7.7 waits for a later task.
- **Default layout is source + preview** (2026-12-11, owner): a user without a stored layout sees the source editor with the preview beside it.
- **View as public is not stored** (2026-12-11, owner): the toggle resets to off on every visit; only the layout is a user setting.
- **Plugin block renderers get { lang, source, attributes, body }** (2026-12-11, owner): a renderer registered with `ctx.ui.render(lang, component)` is mounted in the preview with the block's fence text (`source`), its validated attributes and its body as text. The contract is part of the plugin API snapshot from the first plugin that uses it.
- **View as public keeps its own folds** (2026-12-11, owner): the public view starts with every section expanded and has its own collapse toggles; folds made in the editing panes do not carry over into it, because their offsets belong to the real text.

## Connection UX (P5-10)

- **Unsent edits live in the open page only** (2026-12-11, owner): nothing is written to browser storage; while any change is unsent, leaving the page asks for confirmation (`beforeunload`). The Yjs document holds them, and the reconnect handshake sends them.
- **Read-only comes from the page's load data, not from the wire** (2026-12-11, owner): the page sets read-only from its permission and the protocol status; a `read-only` refusal switches the editor to read-only mid-session. The collaboration wire format does not change.
- **Reconnect backoff** (2026-12-11, owner): 0.5 s, doubling to a 30 s cap, with full jitter; unlimited attempts. A "Reconnect now" button and the browser's `online` event retry at once.
- **Close 1001 reconnects at once; close 1008 ends the session** (2026-12-11, owner): 1001 (draining) reconnects without backoff so that another instance takes it. 1008 (access ended) makes the editor read-only and shows the reason; unsent edits stay visible and are flagged as not saved.
- **Refusals** (2026-12-11, owner): `rate-limited` reconnects with backoff, and the handshake sends the unsent changes again; `too-large` and `room-full` cannot succeed on retry, so the changes stay flagged as not saved with the reason.
- **No client-side cap on unsent edits** (2026-12-11, owner): the server's update and room limits are the only ceiling.
- **The status region speaks on state changes only** (2026-12-11, owner): each retry updates the visible text, not the spoken text.

## Protocol create, list and view (P6-4)

- **The internal protocol page is `/protocols/<slug>`** (2026-12-11, owner, after a question on the alternative): one page per protocol for the people who may read it internally or edit it. The public `/p/<type>/<slug>` route stays public-only for published protocols (SPEC 7.5, 10.9); it is not reused for the internal page, so public caching, `noindex` and the public layout keep their meaning. The version shown (public or internal) follows `readProtocolText` and the reader's permission, with a plain GET link to view the public version.
- **Creation is a dedicated page, `/protocols/new`** (2026-12-11, owner): meeting type, date, optional start time and a "start now" checkbox. The form is a remote form; the page also carries a `<noscript>` notice, because creation is not one of the no-JavaScript journeys of SPEC 7.6.
- **A new protocol's front matter holds the date, and the type's start and end when it has them** (2026-12-11, owner): `date: YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` when the type has a default start time; `end` follows from the default duration (`HH:mm` on the same day, a full date and time otherwise). No `type` key (the type is not in the Markdown) and no `title` key.
- **The protocol list** (2026-12-11, owner): newest date first, 25 per page; filters for meeting type, status and a from and to date, as a `GET` form with real pagination links. The date of a planned protocol comes from its slug, as decided in P6-9.
- **History UI** (2026-12-11, owner): automatic versions are written by a keyed job per protocol (`core:collab/auto-version`, singleton key, queued 10 minutes after an update, no timer), and by the compaction job when it merges updates; the job saves a version only when the text differs from the newest version. Each version stores its authorship as `spans` (a nullable `jsonb` column of `document_version`, written from `blame()` when the version is saved), so a diff colours text by author even after compaction; versions without spans (and text they do not cover) show an unknown author. This replaces "blame at an earlier version" of the 2026-12-10 decision. A restore records `restored_from_id`. The diff is a line diff with the `diff` package (a devDependency, bundled). Reading history, versions and diffs needs `core:history.read`; naming a version and restoring need `core:protocol.edit` and are refused on publishing or published protocols. Restore appends a user update that replaces only the differing lines, saves an `auto` version and writes `core:protocol.version-restored` in the same transaction; naming writes `core:protocol.version-named`. The page is `/protocols/<slug>/history` (`?version=<id|current>`, `?from=<id>&to=<id|current>`), readable without JavaScript.
- **Indexer** (2026-12-11, owner): `core:indexer/index` is a keyed job per protocol, queued in the transaction of every appended update (system edits too) 2 s later, and `core:indexer/reindex` (every ten minutes) queues the protocols whose newest update id differs from the new `protocol.indexed_up_to_id` (a plain number, no foreign key). The registry comes from an injected provider that is core-only for now (no plugin contributes syntax before P8/P9); wiring the enabled plugins' contributions into it is left to the first task with a real one. Lint is not run by the indexer: its diagnostics are never stored and are computed where they are read (deviation from the text of the specification). Under the protocol's advisory lock, one transaction assigns live-namespace IDs as a system edit through the collaboration append, projects the front matter (start, end and date-only, left empty while the protocol is planned), `has_internal` and `agenda_item`, runs plugin `index` handlers (live mode; compile-activated namespaces skipped) on a tree without the nodes the nesting rules forbid, and writes the outbox event `core:document.indexed`. An internal agenda item's `title` is its scope's public title (the heading text when it has no `title` attribute, as the placeholder shows it), its real heading is in `internal_title`, and its anchor is `internal-<n>` by scope ordinal; public anchors are heading slugs, never of the `internal-<n>` shape.

## Attachments (P6-6)

- **One download route, `/protocols/<slug>/attachments/<name>`** (2026-12-11, owner): it serves signed-in and anonymous readers. A public attachment needs `core:protocol.read` (anonymous visitors hold it only on published protocols of types with anonymous read), an internal one `core:protocol.read-internal`; anyone else gets the same 404 as for a missing attachment. P7-5's public page links to the same URL. The public `/p/<type>/<slug>` page does not exist yet, so no second route was added.
- **The limits are the instance setting `attachments`, edited on `/admin/attachments`** (2026-12-11, owner): the largest file in bytes and the allowed media types, defaulting to 25 MiB and documents, images and archives (Q7). A new global admin permission `core:attachment.manage` guards the page and the form; each change writes `core:attachment.limits-changed`.
- **Editor scope** (2026-12-11, owner): the panel on the protocol page and pasting or dropping an image into the source editor are in; the attachment picker dialog of the visual editor waits for that editor's task. A pasted image becomes an internal attachment, renamed (`name-2.png`) when the name is taken.
- **Facts the later tasks rely on** (2026-12-11): uploading and removing use `core:attachment.upload` (editorial) and are refused with `protocol-read-only` once the protocol is publishing or published. The upload route takes a multipart form (`file`, `access`, optional `name`, `renameIfTaken`) and answers JSON when asked for it, otherwise it redirects back, so the panel's form works without JavaScript. Names are checked with `isAttachmentName` (no `:`, `/`, `\`, `..`, `%` or control characters, at most 200 characters), because the document format reads such a source as external. The declared media type must be on the allow-list, and the first bytes of PNG, JPEG, GIF and WebP uploads must match it (`content-mismatch` is answered as `attachment-type-not-allowed`). Responses carry `X-Content-Type-Options: nosniff`, a sandboxing `Content-Security-Policy`, `Cache-Control: private, no-cache` and the SHA-256 as `ETag`; raster images are shown inline, everything else is a download. An image in the text loads through the route by the base path in the Svelte context `ATTACHMENT_BASE`; without it (or with an external source) only the alternative text is shown. The lint context of the editors now receives the protocol's real attachments. Removing an attachment deletes its row and marks the file `deleting` in one transaction. Not done: `X-Robots-Tag` for `noindex` protocols (P7-7) and embedding the bytes in PDF exports (P7-1).
- **How the hook emitters are wired** (2026-12-11, owner): `protocol.update-meta` fires from the indexer when the projected schedule changed, and a `deleteProtocol` service (row, audit, `before` and `after`) carries `protocol.delete` until a delete action exists. `document.before-store` runs on every update a person sends and loads the text for it only while a handler is registered (`hookEngine.has`); the server's own edits skip it.
- **Facts the later tasks rely on** (2026-12-11): the services take the engine as `hooks` (`hookEngine.core`; `noHooks` in `tests/helpers/hooks.ts` for tests that do not care). `before` runs through `runBefore`, which turns a `HookAbort` into the error `hook-aborted` (409) with the plugin's reason. A patched text of `document.before-store` is stored as a system update after the person's update; a veto closes nothing, the connection answers the refusal `vetoed`, which the editor does not show yet. `protocol.update-meta` has no `before` step (the text is already stored). The date in `protocol.create`, `protocol.update-meta` types may be a string because an `after` payload passes through the outbox as JSON; `protocolId` (create, after) and `attachmentId` (upload, after) are optional additions, and `document.indexed` carries `upToId`. `type.save` is not fired by access-list changes or deletion.

## Lifecycle and compile (P6-10)

- **Q27: protocol lifecycle** (2026-12-11, owner): publishing only from `draft`; `draft → in-progress` (reopening) allowed; `drafted_at` is set at the first draft and never reset (the anchor of relative todo reminders) and `compiled_at` keeps the time of the latest compile, so a draft shows both when it began and which state it reflects; in `draft`, items follow the text only at an explicit compile or at publishing, not continuously.
- **How the lifecycle is wired** (2026-12-11, owner): `changeStatus` (`src/lib/server/protocols/status.ts`) is the only function that changes a status: it rejects transitions the table in `src/lib/protocols/lifecycle.ts` does not list (`invalid-transition`), compares and sets on `version` (`protocol-changed`), audits `core:protocol.status-changed` and fires the `protocol.status-change` hook as an outbox event; that event is what webhooks receive as the status-changed event. The header actions are three forms (`start`, `compile`, `reopen`; `core:protocol.edit`) that work without JavaScript. "Compile draft" moves `in-progress → draft` and queues the keyed job `core:indexer/compile` (singleton key: the protocol id) in the same transaction, so the compile runs once however many requests ask for it.
- **Compile** (2026-12-11): `compileProtocol` runs in one transaction under the protocol's indexing lock: the ID pass in `compile` mode (system edits through the collaboration write path), the `index` handlers of `activation: 'compile'` namespaces in `compile` mode, then `compiled_at` and `compiled_up_to_id`, and the audit entry `core:protocol.compiled`. A crash rolls everything back, the retry starts again; the plugins' reconciliation must be idempotent. Moving the origin of an item that occurs in other protocols is the owning plugin's rule inside its `index` handler. `deleteProtocol` takes a `reconcile` function (`reconcileDeleted`: the handlers against an empty text). The page shows "text changed since the last compile" in `draft` when `compiled_up_to_id` is older than the newest update.
- **P4-18 is split: the editors now, the publish dialog with P7-4** (2026-12-11, owner): P4-18 depends on P7-4 (publishing), which is not built, so the publish dialog's blocker checklist and its collapsed list of suppressed errors move to P7-4. That task reuses the shared entry (`src/lib/editor/diagnostics/DiagnosticEntry.svelte`) and the actions (`applyIgnore`, `runAction`). The visual editor's "Ignored" chip is the marker of a suppressed diagnostic (it opens the same popover) rather than a rendering of the comment's text.
- **How the ignore actions write** (2026-12-11): each action is one `applyStructuredEdit` with a per-editor origin that the session's undo manager tracks, kept as its own undo step. A comment on the line is extended only when its reason is the same (or both have none); otherwise a second comment follows. The heading attribute holds one reason, so an agenda item that already ignores other rules for a different reason answers `reason-conflict` ("Ignore this instance" is the way out), and a reason with characters that an attribute cannot hold (`isWritableValue`) answers `unwritable-reason`. In YAML front matter the comment is written only when the data reads the same afterwards (a block scalar is refused). "Remove ignore" matches the rule ID exactly; an alias that a suppression uses is not removed from here. An action on text that changed meanwhile finds nothing and says so ("The text has changed …"); nothing is written. The help link of a critical diagnostic goes to `/docs/rules/<rule-id with / and : replaced by ->`, which the rule documentation (P4-20) provides.

## Quick fixes in the editors (P4-22)

- **The publish checklist's fixes and the todo form button wait for their tasks** (2026-12-11, owner's P4-18 split applied here): the publish dialog is P7-4's and the todo form's "Convert to explicit time" is P8-5's. Both reuse `createQuickFixes` (`src/lib/editor/diagnostics/quickfixes.ts`) and `DiagnosticEntry`'s `fixes` and `onFix`, so they need no new fix logic. The user docs page belongs to P4-20, which has not been written; it must describe the quick fixes.
- **How the editors get their fixes** (2026-12-11): an editor takes an optional `quickFixes` (made by `createQuickFixes`); without it no fixes are shown. `diagnosticItems` asks for the fixes once per lint run, so the buttons are there when an entry opens. The editors lint again every minute (`FIX_REFRESH_MS`), which refreshes time fixes; this is a display refresh, not business logic. `ProtocolEditors` builds the fixes only when the user may edit, and gives the rules context the protocol's id, its status and today's date, an empty type and no plugin settings, because the core fixes read none of those and the plugin lint rules are not wired into the page yet; whoever wires them in passes the real values.
- **Announcements** (2026-12-11): an applied fix says "Fixed: <label>" (the fix's own label, for example "Replace with anna"), joined with "No problems left." when the visual editor has no diagnostic left, so the second message does not replace the first.

## Screenshot tooling (P6-11)

- **Fixed theme and viewport per page, WebP, no alt text in the folder** (2026-12-12, owner): instead of a random choice per run, each page of `tools/screenshots/manifest.ts` has a fixed theme and viewport, so a run always gives the same images (`--seed` is dropped). Files are WebP, written with the browser's own encoder (no image dependency). The descriptions are the README's alt text; the folder holds only images. A page may be cropped or reduced to one component. The check `docs:screenshots-check` is a step of the existing `lint` job (no new required job).
- **The demo seed** (2026-12-12): `src/lib/server/db/seed/demo.ts` is the first seed: three invented meeting types with access lists and protocols around today in every state that exists (planned, in progress, draft). Todos and motions appear as text blocks; published protocols, plugin administration with plugins, todos and motions pages join the manifest with their tasks.

