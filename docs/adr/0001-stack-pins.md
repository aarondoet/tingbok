# ADR 0001: Stack pins and verification findings

- Status: accepted
- Date: 2026-12-02

## Context

Before any production code is written, every part of the stack that was not yet proven in this project was checked with throwaway spikes. The spikes ran against real services: PostgreSQL 19.0, Keycloak 26.8.2, Radicale and CUPS' `ippeveprinter`, plus Chromium, Firefox and WebKit through Playwright. This ADR records the versions, the flags each library needs, and every finding that changes how the code must be written. The spike code was not kept. What it proved is written down here, and the patterns it found become part of the tasks that use them.

## Decision: versions

The table holds the current versions; they were last updated on 2026-12-26 (`docs/decisions.md`). The findings below were made with the versions of 2026-12-02.

| Concern | Package / tool | Version | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | 26.14.0 | LTS line "Lithium". Pinned in `.node-version` and `engines` (`^26.14.0`). Matches the `node:26-slim` image (`sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389`). |
| Framework | `@sveltejs/kit` | 3.7.0 | `@sveltejs/adapter-node` 6.0.8, `@sveltejs/vite-plugin-svelte` 7.4.0 |
| UI compiler | `svelte` | 5.63.0 | |
| Build | `vite` | 8.4.6 | bundles with `rolldown` 1.6.0 |
| Language | `typescript` | 6.0.3 | TypeScript 7 exists, but `typescript-eslint` 8.77 supports only `<6.1`. |
| Database | PostgreSQL | 19.0 | image `postgres:19` |
| ORM | `drizzle-orm`, `drizzle-kit` | 1.0.0-rc.6 | installed from the `rc` tag |
| Driver | `postgres` (postgres.js) | 4.4.0 | v4 line (since 2026-10-29); Drizzle detects v4 explicitly |
| Jobs | `pg-boss` | 12.43.0 | brings its own `pg` pool |
| Auth | `better-auth` | 1.7.32 | with `@better-auth/drizzle-adapter` 1.7.32, `@better-auth/api-key` 1.7.32; schema CLI is the `auth` package of the same version |
| Collaboration | `@y/y` | 14.0.0-rc.31 (exact) | with `@y/protocols` 1.0.6-rc.1 and `@y/codemirror` 0.0.0-4 (exact); `lib0` 1.0.0-rc.37 |
| WebSocket | `ws` | 8.23.4 | |
| Validation | `valibot` | 1.6.0 | `@valibot/to-json-schema` 1.8.1 |
| Time | native `Temporal` | Node 26 | `temporal-polyfill` 1.0.9 for runtimes without it |
| Tokens | `jose` | 6.3.1 | |
| PDF | `playwright-core` | 1.66.1 | system Chromium in the image |
| Templates | `liquidjs` | 10.31.1 | |
| CalDAV | `tsdav` | 2.5.3 | |
| iCalendar | `ical.js` | 2.2.1 | |
| IPP | in-repo encoder | — | no usable library, see below |
| Changelog | `@changesets/cli` | 3.2.0 | Release PR through `changesets/action` v2.1.2 |
| Image build | Docker Buildx / BuildKit | `docker/setup-buildx-action` v4.4.1, `docker/build-push-action` v7.4.0 | GitHub-hosted `ubuntu-latest`, `linux/amd64` only |

Exact pins (no range) apply to the Yjs 14 packages because they are release candidates. Everything else is pinned through `package-lock.json`.

## Findings

### Runtime

- Node 26 has `Temporal` and `Intl.DurationFormat` natively.
- `Temporal.Now.timeZoneId()` returns `UTC` when `TZ` is unset and **silently `UTC` for an invalid `TZ`**, so `TZ` must be validated by the config module. It returns `Etc/Unknown` for an **empty** `TZ`, so an empty value is treated as unset.
- Chromium 159, Firefox 159 and WebKit 27.2 all have native `Temporal` and `Intl.DurationFormat`. The SDK's time accessor stays native-first, with the polyfill for older browsers.

### SvelteKit 3

- Remote functions still need `experimental: { remoteFunctions: true }` on the `sveltekit()` plugin and `compilerOptions: { experimental: { async: true } }`.
- `$lib` is gone: importing it is a build error (`module_removed_lib`). `#lib` is declared through the `imports` field of `package.json`.
- The `transport` hook in `src/hooks.ts` carries `Temporal` values through `query` arguments, `command` arguments and every result.
- `form` fields always arrive as strings, so form schemas need string→Temporal transforms (`v.pipe(v.string(), v.isoDate(), v.transform(...))`). `form.preflight(schema)` validates on the client with the same schema. The same form also works as a plain POST without JavaScript. Field names are namespaced by the form (`title/<hash>/<name>`), so tests select them by prefix.
- **adapter-node 6 still reads `ORIGIN` at runtime.** `kit.paths.origin` is a build-time setting and takes precedence (`ORIGIN` is then ignored with a warning). Without either, the origin comes from the `Host` header and `PROTOCOL_HEADER`, and the protocol defaults to `https`, so plain `http` without an origin fails the CSRF check (403). Behind a proxy, `PROTOCOL_HEADER`/`HOST_HEADER` produce the right origin, and a foreign or wrong-scheme `Origin` gets 403. Decision: see `docs/decisions.md` ("Origin from `PUBLIC_URL`").
- Top-level `await` survives in Rolldown client chunks and works on direct load and on client-side navigation in all three engines, as the per-locale message loading needs.
- `vite.runnerImport(file, { configFile: false, plugins })` loads a plugin manifest that imports `virtual:i18n/*` through a plugin, and reports the virtual id among its dependencies.

### Custom server entry and WebSockets

- Neither SvelteKit 3 nor adapter-node 6 supports WebSockets. adapter-node exports `handler` from `build/handler.js`, which awaits `server.init()` at module load.
- If `server/index.ts` imported `src/lib` code, that code would be bundled a second time, outside SvelteKit's server bundle (a second database pool, a second plugin registry). The chosen pattern avoids this; see ADR 0002.

### Database (PostgreSQL 19, Drizzle v1 RC, postgres.js 4)

- Transactions, rollback, nested savepoints, RQBv2 (`defineRelations`, object `where`/`with`) and the select builder work.
- The session time zone is set with `postgres({ connection: { TimeZone: "UTC" } })`.
- Drizzle has no built-in Temporal mode, so custom column types are used. **`fromDriver` receives two text formats**: top-level columns give `2026-12-24 18:30:00` / `…+00`, while values inside a relation (JSON) give `2026-12-24T18:30:00` / `…+00:00`. Parsers accept both. Microseconds survive.
- Connecting with an options object (no URL) keeps a password with `@:/?#%` intact.
- `INSERT … ON CONFLICT DO SELECT … RETURNING` works on PostgreSQL 19.
- `drizzle-orm/valibot` exists for schema helpers.

### Bus (`LISTEN/NOTIFY` with postgres.js)

- `sql.listen(channel, onNotify, onListen)` calls `onListen` initially and again after the backend is killed (`pg_terminate_backend`), and re-issues `LISTEN` by itself.
- `pg_notify` inside a Drizzle transaction is delivered only on commit and dropped on rollback.
- `pg_notification_queue_usage()` is readable by a non-superuser application role.

### Jobs (pg-boss 12)

- `send(name, data, { db: fromDrizzle(tx, sql) })` (built-in adapter) enqueues inside the caller's Drizzle transaction: the job is invisible before commit and gone after a rollback. Two instances deliver a job exactly once.
- **`singletonKey` deduplicates only with a queue policy that limits it** (`short`, `stately`, `exclusive`, …). With the default `standard` policy, two sends with the same key create two jobs. Debounced jobs therefore use a `stately` queue with `singletonKey` and `startAfter`.
- pg-boss creates its own schema, so its role needs `CREATE` on the database.
- pg-boss statically imports `@opentelemetry/api`, which matters for bundling (below).

### Authentication (better-auth 1.7 with Keycloak 26)

- The relations-v2 Drizzle adapter is imported from `@better-auth/drizzle-adapter/relations-v2` and needs the schema and `defineRelations`.
- The schema generator moved from the deprecated `@better-auth/cli` to the `auth` package (`npx auth generate`). It still emits Drizzle's removed v0 `relations()` API, which `drizzle-orm` 1.0 no longer exports, so that part is replaced by `defineRelations`. The generated tables use `Date` columns (better-auth works with `Date` internally), so the generated auth schema is exempt from the `Date` lint rule.
- Generic OIDC providers are first-class social providers in 1.7: sign-in through `auth.api.signInSocial({ body: { provider } })` (`POST /sign-in/social`), callback at `/callback/:id`.
- **better-auth's endpoints accept only JSON** (a form POST gets 415). Signing in without JavaScript works through an app route (a link or a form post) that calls `signInSocial(…, { asResponse: true })`, forwards the `Set-Cookie` (state) and answers 302 to the provider. The whole login completed with JavaScript disabled, with PKCE and a confidential client.
- `user.additionalFields.locale` plus `databaseHooks.user.create.before(user, ctx)` stores the locale from `Accept-Language` (`ctx.request` is available). No separate preference table is needed.
- Sessions live in the database and are valid on every instance. The cookie cache is off (`session.cookieCache.enabled: false`).
- **Forced refresh:** `auth.api.refreshToken({ body: { accountId, userId } })`, where `accountId` is the **account row id** (the provider's subject gives `ACCOUNT_NOT_FOUND`). After a group change in Keycloak it returns an access token and an ID token with the new groups, updates the stored `idToken` and rotates the refresh token.
- OAuth tokens are stored in plain text by default, so `account.encryptOAuthTokens: true` is set.
- With refresh-token rotation and reuse detection in the provider, replaying a rotated-out token gives `invalid_grant` and revokes the whole token family. The next refresh in the app then fails. better-auth reports every refresh failure as `FAILED_TO_REFRESH_ACCESS_TOKEN` (400), without the `invalid_grant` detail, so the app treats any refresh failure as the end of the session. After a revoke in the provider, the better-auth session stays valid until the app reacts.
- **Two instances refreshing the same account concurrently would trip reuse detection**, so the forced refresh is serialised per account (a row or advisory lock in the group-refresh job).
- Groups source: after a refresh, the access token (a JWT on Keycloak), the ID token (Keycloak issues one on refresh) and `userinfo` all carry the new groups. OIDC does not guarantee an ID token on refresh, so **`OIDC_GROUPS_SOURCE` defaults to `access_token`**.
- `rateLimit: { storage: "database" }`: the counter is shared by two instances and stays exact under 40 parallel requests (4 of 40 passed with a limit of 4). Requests without a trusted client-IP header all share the key `no-trusted-ip`, so `advanced.ipAddress.ipAddressHeaders` must name the proxy's header.
- **Against the in-repo mock OIDC provider** (`tools/mock-oidc`), the same results hold: better-auth's generic OIDC provider signs in through `/sign-in/social` with PKCE `S256` and `offline_access`, and a session exists afterwards. A forced `refreshToken({ body: { accountId, userId } })` returns tokens with the changed groups, the mock rotates the refresh token, and a refresh fails for a revoked user.

### Collaboration (Yjs 14)

- Yjs 14 is published as `@y/y` and has **no stable release**: `latest` points to 14.0.0-rc.7 and `beta` to 14.0.0-rc.30. The companion packages are pre-releases as well.
- `y-protocols` 1.x and `y-codemirror.next` 0.3 require Yjs 13 and **cannot be used**. Their Yjs 14 counterparts are `@y/protocols` and `@y/codemirror`. Tiptap's collaboration extension also requires Yjs 13; it is not needed, because the visual editor syncs through the project's own bridge over the text type.
- API change: `doc.get(name)` returns the unified `YNode` type (no separate `Y.Text` class); it has `insert`, `delete`, `toString` and `toDelta`.
- **Attribution works as needed:**
  - Recording: for each accepted update, `createContentIdsFromUpdate(update)` is turned into a content map with `createContentMapFromContentIds(ids, [insert attrs], [delete attrs])` and merged with `mergeContentMaps`. It is stored with `encodeIdMap`/`decodeIdMap` (113 bytes in the test).
  - Blame: `type.toDelta({ renderer: createAttributionsRenderer(map) })` returns segments with the inserting user and time.
  - The result is identical after compaction (the whole log merged into one update, applied to a fresh document, with the stored maps reloaded).
  - Blame at an earlier version works with the version's state and the same map.
- `@y/protocols` sync step 1/2 and `UndoManager` work. `@y/codemirror` exports `yCollab`, `ySync` and `yUndoManagerKeymap`.

### Validation and JSON Schema

- `toJsonSchema(schema, { target: "draft-2020-12" })` emits the 2020-12 `$schema`.
- A `transform` action throws by default. `typeMode: "input"` (marked beta) stops before transforms, so the API documents the input type.
- **Custom `v.metadata({...})` keys are copied verbatim** into the JSON Schema. They are therefore named so they are safe in OpenAPI output, or rewritten with `overrideSchema`.

### Printing (IPP)

- No usable npm library:
  - `ipp` 2.0.1 (2018) uses `arguments.callee` and fails as soon as it is bundled.
  - `@sealsystems/ipp` 2.11.0 depends on `moment` (a banned API, with advisory GHSA-4p3w-j4w9-5jqw).
  - `ipp-easyprint` wraps it.
  - `ipp-encoder` dates from 2016.
- A minimal in-repo RFC 8010 encoder and decoder (about 70 lines) passed against CUPS' `ippeveprinter`: Get-Printer-Attributes, Validate-Job, Print-Job (job id), Get-Job-Attributes, and status `0x040b` for an unsupported document format. `ippeveprinter` (Debian `cups-ipp-utils`, which needs `dbus` and `avahi-daemon` running) serves as the fake printer in tests.

### CalDAV and iCalendar (Radicale)

- `tsdav` creates objects with `If-None-Match: *` (412 if the object exists). Updates send `If-Match`: the current ETag gives 204, a stale one 412.
- `client.smartCollectionSync({ method: "webdav" })` does an RFC 6578 `sync-collection` and returns created, updated and deleted objects plus the new token. `syncCalendars` only reports calendar-level changes.
- `ical.js`: after registering the `VTIMEZONE`s, `Event.iterator()` expands a weekly rule with `EXDATE` correctly across a DST change. It has no range API, so the iteration stops at the range end and filters the start. Radicale's server-side `expand` gives the same instances.

### Bundling rule (only unbundleable packages in `dependencies`)

- An app importing every candidate runtime package was built with all of them as `devDependencies`, installed with `npm ci --omit=dev` into a clean directory, booted and exercised. Every package worked, including a PDF rendered by `playwright-core`.
- Candidates checked: `postgres`, `drizzle-orm`, `pg-boss` with `pg`, `better-auth` with its adapter and API-key plugin, `ws`, `@y/y`, `@y/protocols`, `jose`, `valibot`, `@valibot/to-json-schema`, `temporal-polyfill`, `liquidjs`, `tsdav`, `ical.js`, `nodemailer`, `@aws-sdk/client-s3`, `unified` with the remark packages, `yaml`, and `playwright-core` as a dependency.
- **`@opentelemetry/api` must be a runtime dependency.** SvelteKit 3 always externalizes it, so that instrumentation and the runtime share one instance, and `pg-boss` imports it statically. Without it, the server fails with `ERR_MODULE_NOT_FOUND`. See `docs/dependencies.md`.

### Release pipeline

- `changesets/action` v2.1.2 uses `@changesets/cli` ^3.0.3 and takes a `github-token` input. Passing `RELEASE_TOKEN` makes the Release PR's checks run. Its `pr-title` is static, so the workflow computes the next version (`changeset status --output`) before the action to title the PR "Release vX.Y.Z".
- Buildx is available locally (v0.21.0). On GitHub-hosted runners it is verified by the first workflow runs (tasks P0-5 and P0-9). The real Release-PR and `release:cut` runs are done with the project owner on a sandbox repository (P0-9).

## Consequences

- The pins above are the baseline for the scaffold (P0-3) onwards. Changing one of them is a decision recorded in `docs/decisions.md`.
- The Yjs 14 release candidates are upgraded deliberately, with the attribution tests as the gate, until 14.0 is final.
- The following become requirements of later tasks:
  - Temporal column parsing of both formats.
  - The `stately` queue policy for debounced jobs.
  - The per-account refresh lock.
  - Token encryption.
  - The IP header setting.
  - The in-repo IPP encoder.
  - The `@opentelemetry/api` runtime dependency.
