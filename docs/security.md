# Security

The threat model of Tingbok and the controls that answer it. Written for the maintainers and for the operators who run an instance. It describes the state of the code; a control marked **open** is not yet in place, and the reason is given next to it.

## Assets

- **Protocol text**, above all the internal version (`core:protocol.read-internal`). A reader without it must never receive internal text, its marks, its attachments or its history.
- **Accounts and sessions**: sign-in through the identity provider, session cookies, API keys.
- **Secrets**: `SETTINGS_ENCRYPTION_KEY`, the database passwords, the identity provider's client secret, the metrics token, the object storage key, and the passwords, keys and tokens of calendar accounts (sealed in the database).
- **The audit log**: its integrity (a hash chain) and its completeness.
- **Availability** of the instance, which several instances share.

## Actors and trust boundaries

- **Visitors** (anonymous), **members** at the levels `public`, `internal`, `editorial` and `manage` (set per meeting type from identity-provider groups), and **administrators** (`OIDC_ADMIN_GROUP`).
- **API clients** with a key. A key carries its owner's permissions, narrowed by its scopes.
- **Operators**, who control the environment, the database and the identity provider.
- **Plugins** run inside the server process with the server's privileges. Installing one is a trust decision of the operator (ADR 0045). The per-plugin database login limits what a plugin can reach in the database, not what its code can do.
- **External services**: the identity provider, CalDAV servers, webhook receivers, printers, the mail server and the object storage. Each address that the app connects to comes from a user or an operator, so each one passes the outbound policy below.
- **Browsers** run the app's scripts. They are not trusted with secrets; the server never sends a secret to them.

## Controls

| Threat | Control | Where | Checked by |
| --- | --- | --- | --- |
| Script injection (XSS) | A Content-Security-Policy with a nonce per response: `script-src 'self' 'nonce-…'` and no `unsafe-inline` for scripts. Only JSON-LD is inserted as HTML, with `<`, `>` and `&` escaped. | `vite.config.ts` (`csp`), `src/lib/server/http/security-headers.ts`, `src/lib/server/seo/json-ld.ts` | The e2e fixture that fails a journey on any violation (`tests/e2e/test.ts`); the JSON-LD tests |
| Framing (clickjacking) | `frame-ancestors 'none'` and `X-Frame-Options: DENY` | the same | Header unit tests |
| MIME sniffing | `X-Content-Type-Options: nosniff` on every response | `security-headers.ts` | Header unit tests |
| Referrer leaks | `Referrer-Policy: strict-origin-when-cross-origin` | `security-headers.ts` | Header unit tests |
| Cross-window attacks | **Not sent.** `Cross-Origin-Opener-Policy` is left out on purpose: with `same-origin` the sign-in round trip to the identity provider breaks in WebKit (see `security-headers.ts`). Framing is stopped by `X-Frame-Options` and `frame-ancestors` instead. | `security-headers.ts` | The sign-in journeys in WebKit (`tests/e2e/auth.test.ts`, `sessions.test.ts`) |
| Powerful browser features | `Permissions-Policy` turns off camera, geolocation, microphone, payment and USB | `security-headers.ts` | Header unit tests |
| Non-HTML responses running content | Every response that is not HTML and sets no policy of its own gets `default-src 'none'`; attachments and the API answer with `sandbox` | `security-headers.ts`, `src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts`, `src/lib/server/api/router.ts` | Header unit tests; the API integration test |
| Cross-site request forgery | The app's own origin check on form posts, with SvelteKit's rule; remote functions keep SvelteKit's check. One exception (ADR 0085): a plugin's route without a sign-in takes a form without an `Origin`, as servers send it, and never counts it as the signed-in user. The API authenticates with a bearer key, not a cookie. | `src/lib/server/http/origin.ts`, `src/lib/plugin-runtime/routes.ts` | `origin.test.ts` (compares the rule with SvelteKit's own), `tests/e2e/form-origin.test.ts` |
| Internal text leaving the server | Only `readProtocolText` (and the test-only routes) may produce document text; a route inventory names the gate of every route that returns protocol data. The confidentiality matrix calls every route that returns protocol data at five levels (anonymous, public, internal, editorial, admin) and asserts that no internal marker reaches a reader without internal access; the internal and editorial readers must see the internal text. The remote functions of the six form and command files are called as each level by `tests/confidentiality/remote-functions.integration.test.ts`; the test-only collaboration route is exempt (see the residuals). | `src/lib/server/protocol-access/`, `tests/confidentiality/inventory.ts`, `tests/confidentiality/matrix-entries.ts` | `tests/e2e/confidentiality-matrix.test.ts` and the inventory test |
| Indexing of private pages | Every response is `noindex, nofollow` unless the route opts in (public protocol pages and the downloads of public files) | `src/lib/server/seo/handle.ts` | The indexing test in `tests/confidentiality/inventory.test.ts` |
| Brute force and abuse | Sign-in is limited in the database (better-auth); API keys and anonymous API calls have per-minute budgets; each user has a collaboration budget; mail sending has a limit. Every limit is a row in the database, so it holds across instances. | `src/lib/server/ratelimit/`, `src/lib/server/auth/` | `tests/multi-instance/ratelimit.test.ts`, `rest-api-budget.test.ts`, `api-keys.test.ts`, `auth.test.ts` |
| Server-side request forgery (SSRF) | Every outgoing request to a user- or operator-chosen address goes through one policy: private addresses and plain HTTP are refused unless the operator names them (`WEBHOOK_ALLOW_PRIVATE` for webhooks, `CALDAV_ALLOW_PRIVATE` for calendar accounts and `PRINTER_ALLOW_PRIVATE` for the printers; ADR 0067). Every other plugin names its own variable in its manifest (ADR 0068). The request connects to the address that was checked, never follows redirects and has a timeout. Plugins reach the network only through `ctx.http`, which uses the policy of the plugin's list. A printer's `ipp://` address is plain HTTP, so it needs an `http://` entry. | `src/lib/server/http/outbound-policy.ts`, `outbound-target.ts`, `pinned-request.ts`, `src/lib/plugin-runtime/live.ts` | The outbound tests of the HTTP module; `live.integration.test.ts` (each plugin's list) |
| HTTPS downgrade | On an instance whose `PUBLIC_URL` is `https:`, every response carries `Strict-Transport-Security: max-age=31536000` (one year; no `includeSubDomains`, no preload). A plain-HTTP instance sends none. A reverse proxy that sets its own value keeps it. | `src/lib/server/http/security-headers.ts` | The header unit tests |
| Malicious uploads | Attachments: an allow-list of media types, the first bytes of PNG, JPEG, GIF and WebP checked, names without path or control characters, a size limit, stored as files and not in the database. Template assets: the first bytes of fonts checked, a size limit; SVG assets are sanitised like search-engine images (scripts, event attributes and external references are refused). Search-engine images: SVG is sanitised. | `src/lib/server/attachments/`, `src/lib/server/pdf/templates.ts`, `src/lib/server/seo/svg.ts` | The attachment and template tests; `src/lib/remote/templates.integration.test.ts` (the SVG asset cases) |
| Secrets at rest | Settings and sealed values use AES-256-GCM with `SETTINGS_ENCRYPTION_KEY`; the plugin login passwords are derived from it with HKDF. Secret values are never returned to a browser and are redacted from logs and the audit log. | `src/lib/plugin-runtime/settings-secrets.ts`, `src/lib/server/config/derive.ts` | The config and secrets tests; `tests/tooling/secrets.test.ts` |
| Secrets in configuration | Every secret variable is listed in `SECRET_NAMES` and can be given as a value, as a `_FILE` path or as a mounted file. | `src/lib/server/config.ts`, `src/env.ts` | `tests/tooling/secrets.test.ts` |
| Secrets in the repository | The `secret-scan` job runs gitleaks (v8.30.1, checked against its release checksum) on every pull request and push and fails on a finding. Pushes scan their new commits only. The repository's own secret scanning with push protection is a setting of the owner's repository, not a file here. | `.github/workflows/ci.yml` (`secret-scan`) | The CI job |
| Vulnerable dependencies | The image is scanned with Trivy in CI and fails on HIGH and CRITICAL vulnerabilities that have a fix. The `dependency-audit` job runs `npm audit --omit=dev --audit-level=high` and fails on a high or critical advisory in the production packages. Development-only advisories are reported by `npm audit` and do not block. | `.github/workflows/ci.yml` | The CI jobs |
| Privilege escalation in the database | Four kinds of login: the app login (reads and writes the core tables; on the audit log it may only add and read entries), the migrator (owns the schema), the audit purge login (the only login that deletes audit entries) and one login per plugin (its own schema only, plus the outbox and audit inserts). No login is a superuser or may create roles or databases. | `src/lib/server/db/migrate.ts`, `src/lib/plugin-runtime/db.ts` | `src/lib/server/db/roles.integration.test.ts` (every grant of every login, read from the catalog), `migrate.integration.test.ts`, `db.app-login.integration.test.ts` |
| Tampering with the audit log | A trigger assigns each entry a hash that links it to the previous one; the app login cannot update or delete entries. A purge records its own anchor. | `src/lib/server/audit/`, ADR 0024 | `src/lib/server/audit/` tests and `migrate.integration.test.ts` |
| Hostile plugin code | Plugin actions are permission-checked, the plugin's data is in its own schema and its events go through the outbox. A plugin cannot widen the outbound policy. | `src/lib/plugin-runtime/`, `packages/plugin-sdk/` | The plugin runtime tests and the conformance suite |
| Races between instances | Correctness never depends on process memory: row locks, advisory locks and compare-and-set in the database (SPEC §3.5). | `src/lib/server/` | The multi-instance suite |

## Residual risks

- **Printers on private networks** are refused until the operator names them in `PRINTER_ALLOW_PRIVATE`. This is a change for existing instances: a LAN printer stops answering until its host is named.
- **Development-only dependencies** have moderate advisories (reported by `npm audit`, not blocking). They are not in the production image.
- **Confidentiality matrix exemptions**: the browser runs of the matrix do not submit forms, so the six remote form and command files (attachments, webhooks, history, meeting types, protocols, SEO) are covered by `tests/confidentiality/remote-functions.integration.test.ts` instead: every export is called as each level, and the test fails for a new export. The test-only collaboration route returns the raw document by design and is exempt, covered by `tests/multi-instance/collab-attribution.test.ts`. The owner has to confirm the collaboration route exemption.
- **Typed IDs refer to issued items (fixed 2026-12-22)**: the compile gives IDs out, and a typed `M-n` or `T-n` that no item was given is an error (`core/unknown-id`) that creates nothing. Motions and todos count only issued IDs when they project items. Before this, a motion or todo could declare its own ID and merge with a later issued one, so the second one's occurrences joined the first one's type.
- **Plugins run with the server's privileges.** The operator decides which plugins to install (ADR 0045). The database login of a plugin does not protect against the plugin's own code.
- **The app login reads and drains each plugin's outbox and audit table** (`_outbox`, `_audit`). That is how events reach webhooks and the audit log. The rows hold the event metadata that a plugin writes, so a plugin must not put document text in an event; the confidentiality suite checks that webhook payloads carry none.
- **`style-src-attr 'unsafe-inline'`.** Svelte renders some `style` attributes (bar and editor sizes). Style attributes run no script, so they are allowed. Styles in `<style>` elements and scripts need a nonce.
- **The replayed image events** Svelte writes into the HTML (`onload="this.__e=event"` on images) are allowed by their hash, the only inline handler the policy allows. A change of the Svelte version can change the attribute; the e2e journeys with images then fail, and the hash in `vite.config.ts` is updated.
- **No `form-action` in the policy.** The sign-in form answers with a redirect to the identity provider, and browsers apply `form-action` to that redirect, so naming `'self'` would block sign-in. The identity provider's origin is only known at runtime, so the directive is left out.
- **HSTS applies only to `https:` instances.** The first plain-HTTP visit is not protected by it; a reverse proxy that serves the instance over HTTPS can add `preload` or `includeSubDomains` itself if the operator wants them.
- **Secret scanning on GitHub** (push protection) must be switched on in the repository settings by the owner.
- **SVG template assets** are sanitised, so a template that used a script or an external reference in an SVG must be changed before it can be uploaded again.

## How to check

- `npm run verify` runs the unit, component, integration and end-to-end suites, the tooling tests and the build checks.
- The end-to-end fixture fails any journey on a Content-Security-Policy violation.
- The mock identity provider must not reach the production bundle or the image: `scripts/check-no-mock.ts` runs in CI on the build and on the image.
- The privilege audit (`roles.integration.test.ts`) fails when a grant appears that no login should have.

When a control changes, update the row here in the same pull request.
