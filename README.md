# Tingbok

Tingbok helps organisations such as clubs, boards, student councils and committees prepare, hold, record, publish and follow up on their meetings. A meeting's record, the *protocol*, is a Markdown document with structured blocks for decisions, todos and attendance. Several people can edit it at the same time, in a visual editor or as text.

> **Status:** early development. Nothing below is usable yet; sections marked *(planned)* describe what is being built. Released versions and their changes are listed on the [Releases page](https://github.com/aarondoet/tingbok/releases).

- [1. Using the app](#1-using-the-app)
- [2. Hosting](#2-hosting)

---

## 1. Using the app

### Concepts *(planned)*

- **Meeting types** describe how a body meets: who may read, see internal parts, edit and manage its protocols (from your single sign-on groups), its recurrence, default agenda, required fields, and the rules for invitations and locking the agenda.
- **Protocols** are the minutes of one meeting. They move from planned to draft to published; publishing freezes the text and stores its PDF.
- **Access levels:** everyone who may read a protocol sees its public version. Parts marked *internal* are visible only to a smaller group. Editors can change the text.
- **Plugins** add todos, motions and decisions, attendance, meeting scheduling, mail, calendars, printing and search. Admins enable the ones they need.

### Quick tour *(planned)*

Screenshots of the dashboard, the protocol list, the editor, a published protocol, the meeting type and plugin administration, todos and motions will appear here. They are generated from a demo instance.

### Help

The app has built-in documentation in English and German, linked from every page *(planned)*.

---

## 2. Hosting

### Requirements

- A container runtime (Docker with Compose v2, or any OCI runtime).
- PostgreSQL 19.
- An OpenID Connect provider for sign-in, for example Keycloak.
- For several instances: shared storage, either an S3-compatible bucket or a volume mounted on every instance (see "Stored files").

### Quick start with Docker Compose

```sh
git clone https://github.com/aarondoet/tingbok.git && cd tingbok
mkdir -p secrets
openssl rand -base64 24 > secrets/db_password
openssl rand -base64 32 > secrets/settings_encryption_key
printf %s '<client secret>' > secrets/oidc_client_secret
export OIDC_ISSUER=https://sso.example.org/realms/main OIDC_CLIENT_ID=tingbok
export OIDC_ADMIN_GROUP=tingbok-admins
docker compose up -d
```

Then open <http://localhost:3000>. Register Tingbok at your OpenID Connect provider first (see "Configuration" below); the header of `docker-compose.yml` also shows how to try it with the mock provider instead. `docker-compose.yml` runs the app with PostgreSQL 19; add `--profile mail` for a Mailpit test mail server on <http://localhost:8025>. The image tag is chosen with `APP_VERSION` (default `latest`, the newest release).

### Image

`ghcr.io/aarondoet/tingbok` *(published from the first release)*:

| Tag | Meaning |
| --- | --- |
| `X.Y.Z`, `X.Y`, `X`, `latest` | Releases. `X.Y.Z` never changes. |
| `edge` | The newest build of the default branch. |
| `sha-<commit>` | A specific build. |

The image contains Chromium and fonts for PDF export. A smaller image without PDF export can be built with `docker build --target slim .`. The container runs as a non-root user, listens on port 3000 and has a health check on `/healthz`.

### Configuration

Every variable is described in [`.env.example`](.env.example). The essentials:

- `PUBLIC_URL`: the address users open, without a path, for example `https://tingbok.example.org`.
- The database in parts: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` and `DB_SSL` (`verify`, `no-verify` or `off`). A `DATABASE_URL` is not supported.
- `SETTINGS_ENCRYPTION_KEY`: 32 random bytes in base64 (`openssl rand -base64 32`). Keep it safe; changing it makes stored secrets unreadable and signs every user out.
- Sign-in through your OpenID Connect provider (there are no passwords): `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Register Tingbok at the provider as a confidential client with the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`. `OIDC_SCOPES` defaults to `openid profile email offline_access`. `OIDC_ADMIN_GROUP` is required: members of this group at the provider are admins. The groups come from the claim `OIDC_GROUPS_CLAIM` (default `groups`) in the token named by `OIDC_GROUPS_SOURCE` (default `access_token`) and are refreshed every `GROUPS_REFRESH_INTERVAL_SECONDS` (default 300); see "Single sign-on" below. Signing out of Tingbok ends the Tingbok session only; the session at the provider stays, so the next sign-in may not ask for a password again. Users see every browser they are signed in on (browser, network address, sign-in and expiry) on their Sessions page, and can sign out everywhere else from there.
- Behind a reverse proxy, set `ADDRESS_HEADER` (and `XFF_DEPTH`) so that sign-in limits count per client, not per proxy; see `.env.example`.
- `TZ`: the time zone for meetings and reminders, for example `Europe/Berlin`. Without it, the container's zone (UTC) is used.
- `DB_POOL_MAX`: the most database connections each instance opens (default 10).
- `PLUGIN_UPDATE_CHECK`: `1` checks the pinned third-party plugins against their repositories once a day and shows the results on the plugin administration page (default off). Nothing is installed by the check.
- `PLUGIN_DB_POOL_MAX`: the most connections each plugin's pool opens per instance (default 2). `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` (default 60) is how long an idle one stays open.

**Secrets** (`DB_PASSWORD`, `DB_MIGRATE_PASSWORD`, `DB_AUDIT_PURGE_PASSWORD`, `DB_SSL_CA`, `SETTINGS_ENCRYPTION_KEY`, `OIDC_CLIENT_SECRET`, `STORAGE_S3_SECRET_ACCESS_KEY`, `METRICS_TOKEN`) can be given as the variable itself, as a file named in `NAME_FILE`, or as a Docker or Kubernetes secret mounted at `/run/secrets/<name>` (for example `/run/secrets/db_password`). The compose files use Docker secrets.

To check a configuration without starting the app, run `docker compose run --rm app node build/config-check.js`. It lists where each value comes from (never the value) and reports every problem.

### Database and migrations

The app needs PostgreSQL 19. Every instance brings the database schema up to date when it starts, before it serves anything: instances take turns, so with several of them one migrates and the others find nothing left to do. If an instance cannot migrate (the database is unreachable, a migration fails, privileges are missing), it logs why and exits; your orchestrator restarts it. To migrate before a rollout instead, run `node build/migrate.js` with the same configuration.

By default `DB_USER` migrates, so it must own the schema (as the database's owner does in the compose files). To keep DDL rights away from the login that serves requests, use two logins: an owner that migrates, set as `DB_MIGRATE_USER` and `DB_MIGRATE_PASSWORD`, and a plain login as `DB_USER`. The instance then migrates as the owner and grants `DB_USER` only what it needs. For example:

```sql
CREATE ROLE tingbok_owner LOGIN PASSWORD '…';
CREATE ROLE tingbok_app LOGIN PASSWORD '…';
CREATE DATABASE tingbok OWNER tingbok_owner;
```

`GET /readyz` answers 200 when the instance can take traffic: the database answers, its schema matches what this version supports, its job queue answers, its stored files are usable (for the local directory: it exists and this instance may write to it; S3 is not probed), and the bus hears its own heartbeat (see "The bus"). Otherwise it answers 503 and names the failing check. The answer also counts the queued, running and dead-lettered jobs and shows the bus's state; a bus that is only `degraded` keeps the instance ready. Point your load balancer's readiness check at it (`/healthz` only says that the process is alive).

`GET /metrics` gives this instance's metrics in the Prometheus text format: the version, the uptime, the readiness checks, the shared job queue, the bus (reconnects, heartbeat round trip, notification queue usage, messages by channel) and the number and duration of requests by route. It is off until you set `METRICS_TOKEN` (a secret, like the others). A scraper then sends `Authorization: Bearer <token>`; without the token the endpoint answers 404, and with a wrong one 401. Each instance reports its own requests, so scrape every instance.

Every log line names its instance (`INSTANCE_ID`, or a new random name at each start, so set it for a stable name) and, inside a request, the request's `requestId`. Each response carries that ID in `X-Request-Id`; a client may send its own ID (letters, digits, `.`, `_` and `-`, at most 64 characters), and any other value is replaced. Credentials never reach the logs.

### Audit log

Tingbok records security-relevant actions in an audit log: sign-ins, sign-outs, failed sign-ins (with the reason, such as the provider's `access_denied`), changes to a user's groups at the provider, and users signing out on their other browsers. Each entry names who acted, what was affected, when, and from which address and browser; passwords, tokens and other secrets are never written. An entry is saved together with the change it describes, so neither exists without the other.

Entries are linked in a hash chain, so a changed or removed entry can be detected. The log is append-only: the database refuses to change entries, and only one login may delete them, through the purge.

Entries are kept until you purge them. To delete entries older than a number of days, run:

```sh
docker compose run --rm app node build/audit-purge.js --older-than-days 730
```

`AUDIT_RETENTION_DAYS` (unset by default) sets the age the command uses when you give none. The purge records itself in the log, with how many entries it removed. It runs as `DB_AUDIT_PURGE_USER` and `DB_AUDIT_PURGE_PASSWORD` when set, otherwise as the migrating login (`DB_MIGRATE_USER`, or `DB_USER`). With three logins, the one that serves requests can only add and read entries:

```sql
CREATE ROLE tingbok_audit_purge LOGIN PASSWORD '…';
```

Each instance grants the purge login what it needs when it migrates.

With `AUDIT_RETENTION_DAYS` set, the purge also runs by itself every day at 03:30 in the instance's time zone (`TZ`). It is a background job, so it runs once for the whole deployment, whichever instance is free.

### Single sign-on

Tingbok signs users in only through your OpenID Connect provider. Register it as a confidential client with the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`, and allow refresh tokens (the default scopes include `offline_access`).

**Groups.** Access in Tingbok is granted to groups from the provider. At every sign-in Tingbok reads the user's groups from the claim `OIDC_GROUPS_CLAIM` (default `groups`) and stores them. The claim may be a list of names or a single name; a dotted name such as `realm_access.roles` reads a nested claim (a claim whose own name contains the dot wins). Group names are used exactly as the provider sends them, so `/board/members` and `members` are different groups. `OIDC_GROUPS_SOURCE` says where the claim is read from:

- `access_token` (default): the access token, which must then be a signed JWT. Some providers issue opaque access tokens; Tingbok then reports that it cannot read the groups, and you choose another source.
- `id_token`: the ID token.
- `userinfo`: the provider's userinfo endpoint.

Tokens are checked against the provider's published keys, issuer and expiry before their groups are used.

**Users without groups.** If the claim is missing, the user signs in without groups and sees a page once that explains this and asks them to contact an admin. Group overage (Microsoft Entra ID replacing a long group list with a link) is not supported: limit the groups sent to the client instead.

**Refreshing.** Group changes at the provider apply at the next sign-in, and also while a user stays signed in: once the stored groups are older than `GROUPS_REFRESH_INTERVAL_SECONDS` (default 300), Tingbok uses the refresh token to get new tokens and reads the groups again. Only one request refreshes a user at a time, across all instances, so providers that rotate refresh tokens (and reject a reused one) work with several instances; the user's other requests meanwhile see the previous groups. Removing someone from `OIDC_ADMIN_GROUP` removes their admin rights at the next refresh.

- If the provider rejects the refresh token (the user was disabled, logged out by an admin, or the token was revoked), all of the user's Tingbok sessions end at once, and the next page asks them to sign in again.
- If the provider cannot be reached, Tingbok keeps using the stored groups until they are `GROUPS_MAX_AGE_SECONDS` old (default 86400, 24 hours; at least the refresh interval), and asks the provider again at most once a minute per user (or once per refresh interval, if shorter). A failed refresh never ends a session before that. After it, the next failed refresh ends the user's sessions, and the sign-in page says that the provider could not be reached; they sign in again once it is back.
- **Background refresh.** Users who are idle are refreshed too: every `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` (default 14400, 4 hours), the job queue refreshes the groups of every user with an unexpired session, one job per user and once per interval for the whole deployment, whichever instance runs it. A user whose sessions have all ended is skipped. The first run comes one interval after the first start. A user whose provider rejects the refresh loses their sessions at that run; a provider outage ends no session before `GROUPS_MAX_AGE_SECONDS`.
- The token request times out after 10 seconds. With refresh-token rotation, a request the provider still processed after the timeout leaves Tingbok with an outdated refresh token, and the user has to sign in again at the next refresh.

Name, email address and username follow the provider: changes there apply at the next sign-in or refresh.

**Keycloak.** In the realm:

1. Create a client (Client authentication on, Standard flow on) with the redirect URI above. Its secret goes into `OIDC_CLIENT_SECRET`, the issuer `https://<keycloak>/realms/<realm>` into `OIDC_ISSUER`.
2. In the client's dedicated scope, add a mapper "Group Membership" with the token claim name `groups`, and switch on "Add to ID token", "Add to access token" and "Add to userinfo".
3. Decide on "Full group path": on, groups are sent as `/parent/child`; off, only the group's own name is sent. Use the same form in `OIDC_ADMIN_GROUP` and in the access settings of your meeting types. Changing it later changes every group name Tingbok receives, so update those settings at the same time.
4. Leave the `offline_access` client scope assigned (it is by default). Refresh-token rotation ("Revoke Refresh Token" in the realm's token settings) works.

A nightly check runs Tingbok's groups handling against a current Keycloak release with this setup.

### Reverse proxy

Put the app behind a TLS-terminating reverse proxy and set `PUBLIC_URL` to the public address. The proxy must forward WebSocket upgrades (used for live collaboration). `deploy/` has minimal examples for Caddy, nginx, Traefik, Apache httpd and HAProxy; see `deploy/README.md`.

### Running several instances

Any number of identical instances can run against one database: no sticky sessions, no instance affinity. `docker-compose.replicas.yml` shows two instances behind a round-robin Caddy proxy:

```sh
docker compose -f docker-compose.replicas.yml up -d
```

- Give every instance **identical configuration**, including `TZ`.
- Each instance migrates the database at startup (see above); no separate step is needed.
- Plan connections: every instance opens up to `DB_POOL_MAX` pool connections (default 10), up to four for the job queue, plus one short-lived connection while it migrates. Keep instances × (`DB_POOL_MAX` + 4) below the server's `max_connections`.
- Plugins: each enabled plugin opens up to `PLUGIN_DB_POOL_MAX` connections per instance, as its own login. Plan instances × enabled plugins × `PLUGIN_DB_POOL_MAX` on top of the figure above. PgBouncer can sit in front of the pools.
- Plugin schemas: the migrating login creates each enabled plugin's schema and login, which needs `CREATEROLE`. With a separate migrating login (`DB_MIGRATE_USER`), grant `CREATEROLE` to that login only; `DB_USER` never needs it.
- Shared storage: every instance must use the same backend and location (see "Stored files"). Every instance also holds one dedicated database connection for the bus (see "The bus").

### The bus

Instances tell each other about changes (a cache that must be dropped, later a collaboration room that changed) through a bus. It is best effort: a message that is lost is never needed for correctness, because everything it announces is read again from the database, and after a reconnect every instance does so. Today the bus runs over PostgreSQL `LISTEN`/`NOTIFY`, so it needs nothing beyond the database. Each instance keeps one extra connection for it, to `DB_BUS_HOST` and `DB_BUS_PORT` (default: `DB_HOST` and `DB_PORT`; all other `DB_*` values are shared).

- **A transaction pooler breaks it.** `LISTEN` does not work through PgBouncer in transaction mode. If a pooler sits in front of the database, point `DB_BUS_HOST` and `DB_BUS_PORT` at the database itself. An instance that cannot connect the bus at startup logs why and exits.
- **Heartbeat.** Every `BUS_HEARTBEAT_INTERVAL_SECONDS` (default 5) the instance sends a heartbeat through its own bus connection. If none comes back for `BUS_HEARTBEAT_TIMEOUT_SECONDS` (default 15), the connection counts as dead: `/readyz` fails on that instance, the connection is closed and opened again, and the instance then reads the state it may have missed.
- **Queue pressure.** `NOTIFY` messages wait in a queue that the whole database shares (8 GB by default). From `BUS_QUEUE_USAGE_WARN` of it in use (default 0.5) the bus reports `degraded` in `/readyz` and `/metrics` and logs a warning; `/readyz` stays ready, because every instance would otherwise leave rotation at once.
- **Limits.** Every committing transaction that sent a message takes a database-wide lock, so such commits are serialised (fine at the scale Tingbok targets). The queue is emptied only when every listening session has read it: a session that listens and then stays in a long transaction holds it back, and once it is full, every transaction that sends a message fails at commit. Hot standbys cannot `LISTEN`, and messages in flight during a failover are lost (the reconnect covers it).

### Background jobs

Tingbok keeps its background jobs (such as the daily audit purge) in the database, with pg-boss, so they need no extra service and run once across all instances, even if the instance that scheduled them has stopped. The job queue lives in the `pgboss` schema. The instance installs it at startup as the migrating login (`DB_MIGRATE_USER`, or `DB_USER`); when a separate migrating login is set, `DB_USER` is granted what enqueueing and running jobs need on that schema. Nothing at runtime needs schema rights.

Two settings choose what an instance does with jobs:

- `WORKER_ONLY=1`: the instance runs jobs and the schedule, and serves no web traffic (a dedicated worker).
- `WORKER_DISABLED=1`: the instance serves web traffic and runs no jobs; the jobs it enqueues are run by the other instances. At least one instance of a deployment must run jobs.

Without either, the instance does both. Setting both is a configuration error.

On `SIGTERM` an instance drains: it stops accepting connections, lets running jobs finish for up to 30 seconds, closes its database connections and exits with code 0. A job still running after that is retried by an instance once its lease runs out (15 minutes by default), so a job can run twice and must be safe to repeat.

### Event delivery

Changes that must trigger something afterwards (hooks, webhooks, mail, calendar sync, printing) are recorded as events in the database in the same transaction as the change, so an event exists exactly when the change was saved, and is never lost when an instance stops. A background job hands each event to its handlers, one delivery per handler, and retries a failing delivery with growing delays (eight retries). A delivery that still fails is marked dead and kept, with its last error, until an administrator redelivers it. Delivery is at least once, so handlers must tolerate a repeat. Events delivered everywhere are removed after seven days; events with a dead delivery are kept. The tables are `event_outbox` and `outbox_delivery`.

### Stored files

Files (attachments, exports, template assets) are kept outside the database. `STORAGE_BACKEND=local` (the default) keeps them in the directory `STORAGE_LOCAL_DIR`, which must be a volume that every instance mounts; the compose files create one. `STORAGE_BACKEND=s3` keeps them in an S3-compatible bucket: set `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID` and the secret `STORAGE_S3_SECRET_ACCESS_KEY`, and `STORAGE_S3_ENDPOINT` for a server other than AWS (`STORAGE_S3_FORCE_PATH_STYLE=1` for most self-hosted servers). Every instance must use the same backend and location.

An upload is recorded before its bytes are written, and linked only when the change that needs it commits. Two background jobs clean up after failures: uploads that never completed are removed after `STORAGE_PENDING_GRACE_SECONDS` (default 3600), and objects that no record names are removed after `STORAGE_ORPHAN_GRACE_SECONDS` (default 86400). Nothing is removed while a change might still need it.

### Backups

Back up the database with `pg_dump` and copy the stored files: the directory of `STORAGE_LOCAL_DIR`, or the bucket. Restore both together, so that every file a restored record names is present. There is no separate export.

### Upgrading

Upgrades between released versions are rolling: replace instances one at a time. The first new instance migrates the database; the old ones keep working, because a release only adds to the database schema. An old instance whose version the database no longer supports reports not ready on `/readyz` and should be replaced; anything that needs an admin's action is described in the release notes under *Upgrade*.

### Installing third-party plugins

Third-party plugins are compiled into your own image; nothing is installed while the app runs. Copy the [example `Dockerfile` and compose file](docs/examples/plugin-build/) next to your compose setup, list your plugins in the `RUN tingbok-build` line, set `TINGBOK_VERSION` to the version of your app, and run `docker compose build && docker compose up -d`.

- A plugin is named by `github.com/<owner>/<repo>[/<subdir>][@<ref>]`, by any HTTPS git URL (`https://<host>/<path>[:<subdir>][@<ref>]`) or by `npm:<package>[@<range>]`. A subdirectory lets one repository hold several plugins.
- Pin each plugin to a release tag (recommended) or a full commit SHA. Without a ref the newest release tag is used. A branch is accepted, but the build log reports it as not reproducible.
- Before anything is built, each plugin is checked: its manifest is valid, its namespace is not `builtin`, a tag equals its manifest `version`, the app's SDK satisfies its `apiVersion`, it has a committed `package-lock.json`, and it declares no runtime dependency that cannot be bundled. A failed check stops the build and names the plugin and the reason. The build log prints the tag and the commit each plugin resolved to.
- A private GitHub repository needs a token as a BuildKit secret named `github_token`: the example's `RUN` line gets `--mount=type=secret,id=github_token`. The token is never written to an image layer or to the build log.
- To see whether a pinned plugin has a newer release, run `docker run --rm ghcr.io/aarondoet/tingbok:<version>-builder tingbok-build outdated --plugin <spec>…` with the same specifiers as your build. It prints each pin with the newest release and its date, and exits with 1 when a newer release exists. Nothing is cloned or built. Upgrading is always an edit of the Dockerfile and a rebuild.

**Trust:** installing a plugin means trusting its code. Its server code runs inside the app's process with the app's privileges; the database role of a plugin limits what its data access can reach, not what its code can do. Install only plugins you trust, and pin them so that the code you reviewed is the code that runs. Plugins are installed with `npm ci --ignore-scripts`, which does not run their install scripts.

### Printers, calendars, search engines *(planned)*

Network requirements for printers (IPP) and CalDAV servers, and search-engine settings (`SEO_NOINDEX`, `robots.txt`, `sitemap.xml`) will be documented with those features.

### Troubleshooting

- **The container exits at startup with "Invalid configuration":** the lines after it name every missing or invalid variable. Fix them and start again; `config-check.js` (above) shows the same list without starting the app.
- **The container exits at startup with "Could not migrate the database":** the entry's `err` says why. Usually the database is not reachable yet or the migrating login (`DB_MIGRATE_USER`, or `DB_USER`) does not own the schema.
- **`/readyz` answers 503 with `storage` failing:** the local storage directory (`STORAGE_LOCAL_DIR`) is missing or this instance may not write to it. Check that the volume is mounted at that path on every instance, and that the instance's user owns or can write it.
- **`/readyz` answers 503 with `schema` failing:** `migrations-pending` means this instance's migrations are not applied (it should have applied them itself; check its startup log). `code-too-old` means a newer version removed something this one needs: finish the upgrade.
- **The startup log says "Instance time zone UTC (system default…)":** set `TZ` if your meetings happen in another zone.
