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

### Quick tour

The pictures below come from a demo instance with invented data (`npm run screenshots` regenerates them).

**Dashboard.** The meetings that are coming up and the protocols that were drafted recently, as far as you may read them.

![The dashboard in the light theme on a desktop screen: the upcoming meetings of three demo bodies on the left, their recent draft protocols on the right.](docs/screenshots/dashboard.webp)

**Protocol list.** Every protocol you may read, filtered by meeting type, status and date. Here in the dark theme on a phone.

![The protocol list in the dark theme on a phone: the filters above a table of protocols with their date, meeting type and status.](docs/screenshots/protocol-list.webp)

**Protocol editor.** Several people edit the Markdown source at once; the preview next to it follows along and the problems list collects what needs fixing.

![The protocol editor in the dark theme on a desktop screen: the source of a board meeting with its front matter and a motion on the left, the attendance panel on the right.](docs/screenshots/protocol-editor.webp)

**Meeting type access.** Who may read, see internal parts of, edit and manage the protocols of a meeting type is set per type from your single sign-on groups.

![The access lists of a meeting type in the light theme: the groups for public, internal, editorial and manage access as removable chips.](docs/screenshots/meeting-type-access.webp)

**People.** The registry of members (made from the user accounts), guests and contacts, with archive, merge, link and forget behind confirmations, and the groups other plugins use for mentions and attendance.

![The People page in the light theme on a desktop screen: the search and kind filters above a table of people with their kind, handle and id.](docs/screenshots/people.webp)

### Help

The app has built-in documentation in English and German at `/docs`, linked from the footer of every page and from the places where it helps. It covers writing protocols with a cheat sheet, the editors, publishing, administration, the REST API and every enabled plugin. Everyone can read it, also without signing in. The same pages are in [`docs/en/`](docs/en/getting-started.md) and [`docs/de/`](docs/de/getting-started.md).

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

The app reads its configuration from environment variables. [`.env.example`](.env.example) lists the same variables with comments and is a good starting point for an env file. Values are validated at startup, and every problem is reported together.

| Variable | Default | Description |
| --- | --- | --- |
| `PUBLIC_URL` | required | The public origin users open, without a path, for example `https://tingbok.example.org`. Used for links, the CSRF origin check and the origin the adapter serves. |
| `TZ` | the system zone (UTC in the image) | The instance time zone (an IANA id, for example `Europe/Berlin`) for meetings and reminders. Give every instance the same value. |
| `APP_VERSION` | the version in `package.json` | Overrides the version that `/healthz` reports. The image build sets it. |
| `NODE_ENV` | unset (`production` in the image) | With `production`, development-only commands such as `npm run seed` refuse to run. |
| `LOG_LEVEL` | `info` | The lowest level logged: `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. Logs are JSON lines on stdout (error and fatal on stderr). |
| `WEBHOOK_ALLOW_PRIVATE` | unset (off) | Lets webhook endpoints reach private, loopback and link-local addresses. `*` allows every private address; a comma-separated list allows the named hosts (`mycalendar1,*.lan.example`, optionally with a port, as `host:8443`). Plain HTTP is allowed only to hosts written with `http://` (`http://mycalendar1`), and `http://*` allows it to every host. Off by default, so a URL an administrator types cannot reach the instance's own network. Every entry is checked at startup. |
| `CALDAV_ALLOW_PRIVATE` | unset (off) | Lets the calendar plugin's outgoing requests, the CalDAV servers of calendar accounts, reach private, loopback and link-local addresses. The same syntax as `WEBHOOK_ALLOW_PRIVATE`. Off by default, as for webhooks. Plain HTTP is allowed only to hosts written with `http://`, because it sends passwords unencrypted. |
| `PRINTER_ALLOW_PRIVATE` | unset (off) | Lets the printers reach private, loopback and link-local addresses. The same syntax as `WEBHOOK_ALLOW_PRIVATE`. Off by default, so a printer on the local network is refused until its host is named here. An `ipp://` address speaks plain HTTP, so name its host as `http://printer1`; an `ipps://` address needs only the host. |
| `SEO_NOINDEX` | unset (indexable) | `true` or `1` hides public pages from search engines by default (noindex); `false` or `0` allows indexing. Meeting types and protocols can override it. Give every instance the same value. |
| `INSTANCE_ID` | a new random name at each start | The name this instance uses in its log lines: letters, digits, `.`, `_` and `-`, at most 64 characters. Give every instance its own. |
| `SECRETS_DIR` | `/run/secrets` | Where Docker and Kubernetes secrets are mounted. |
| `WORKER_ONLY` | `0` | `1`: this instance runs the jobs and the schedule and serves no web traffic. Cannot be combined with `WORKER_DISABLED`. |
| `WORKER_DISABLED` | `0` | `1`: this instance serves web traffic and runs no jobs; the other instances run them. |
| `METRICS_TOKEN`, `METRICS_TOKEN_FILE` | unset: `/metrics` answers 404 | Secret. The bearer token that `GET /metrics` requires (`Authorization: Bearer <token>`). |
| `DB_HOST` | `localhost` | The database host. |
| `DB_PORT` | `5432` | The database port (1 to 65535). |
| `DB_NAME` | required | The database name. |
| `DB_USER` | required | The login that serves requests. It also migrates the schema unless `DB_MIGRATE_USER` is set. |
| `DB_PASSWORD`, `DB_PASSWORD_FILE` | required | Secret. The password of `DB_USER`. |
| `DB_SSL` | `off` | `verify`: TLS, with the certificate and host name checked. `no-verify`: TLS without checking the certificate (for example a self-signed server certificate). `off`: no TLS (a warning is logged when the host is not local). |
| `DB_SSL_CA`, `DB_SSL_CA_FILE` | unset | Secret. A PEM with the CA that signs the database server certificate, for `DB_SSL=verify`. |
| `DB_MIGRATE_USER` | unset: `DB_USER` migrates | A login that owns the schema and runs the migrations at startup. The instance then grants `DB_USER` only what it needs. |
| `DB_MIGRATE_PASSWORD`, `DB_MIGRATE_PASSWORD_FILE` | required with `DB_MIGRATE_USER` | Secret. The password of `DB_MIGRATE_USER`. |
| `DB_AUDIT_PURGE_USER` | unset: the migrating login purges | The only login allowed to delete audit log entries (used by `node build/audit-purge.js`). With it set, `DB_USER` can only add and read audit entries. |
| `DB_AUDIT_PURGE_PASSWORD`, `DB_AUDIT_PURGE_PASSWORD_FILE` | required with `DB_AUDIT_PURGE_USER` | Secret. The password of `DB_AUDIT_PURGE_USER`. |
| `DB_POOL_MAX` | `10` | The most database connections each instance's pool opens (1 to 100). Plan for instances × `DB_POOL_MAX`, plus one bus connection and a short-lived migration connection per instance, within the server's `max_connections`. |
| `PLUGIN_DB_POOL_MAX` | `2` | The most connections each plugin's pool opens per instance (1 to 100). The budget is instances × enabled plugins × this value. |
| `PLUGIN_DB_IDLE_TIMEOUT_SECONDS` | `60` (1min) | How long an idle connection of a plugin's pool stays open. |
| `DB_BUS_HOST` | unset: `DB_HOST` | The host of the bus connection, when it differs. The bus needs a direct connection: with a transaction pooler (PgBouncer) in front of the database, point it at the database itself. |
| `DB_BUS_PORT` | unset: `DB_PORT` | The port of the bus connection, when it differs. |
| `BUS_HEARTBEAT_INTERVAL_SECONDS` | `5` (5s) | Seconds between the bus's heartbeats, which travel through the bus connection itself to show that it still works. |
| `BUS_HEARTBEAT_TIMEOUT_SECONDS` | `15` (15s) | Without a returning heartbeat for this many seconds, the bus connection counts as dead and `/readyz` fails until it is reopened. Must be greater than the interval. |
| `BUS_QUEUE_USAGE_WARN` | `0.5` | From this share of the database's notification queue in use (above 0, at most 1), the bus reports `degraded` and logs a warning. |
| `STORAGE_BACKEND` | `local` | Where stored files live: `local` (a directory that every instance mounts) or `s3` (an S3-compatible bucket). Every instance must use the same backend and location. |
| `STORAGE_LOCAL_DIR` | required with `local` | The directory that every instance mounts. A relative path is taken from the working directory. |
| `STORAGE_S3_REGION` | required with `s3` | The bucket's region, for example `eu-central-1`. |
| `STORAGE_S3_BUCKET` | required with `s3` | The bucket that holds the files. Create it beforehand. |
| `STORAGE_S3_ACCESS_KEY_ID` | required with `s3` | The access key id. It is not secret. |
| `STORAGE_S3_SECRET_ACCESS_KEY`, `STORAGE_S3_SECRET_ACCESS_KEY_FILE` | required with `s3` | Secret. The secret access key. |
| `STORAGE_S3_ENDPOINT` | unset: AWS | The endpoint of an S3-compatible server, as an absolute `http` or `https` URL. |
| `STORAGE_S3_FORCE_PATH_STYLE` | `0` | `1`: path-style addressing (`endpoint/bucket/key`), which most S3-compatible servers need. |
| `STORAGE_PENDING_GRACE_SECONDS` | `3600` (1h) | An upload that never completed is abandoned after this many seconds, and its object is removed. |
| `STORAGE_ORPHAN_GRACE_SECONDS` | `86400` (24h) | An object that no file record names is removed once it is this old (it may belong to an upload that is still running). |
| `CHROMIUM_PATH` | unset | The Chromium binary that renders PDFs. The container image sets it; unset, the browser that Playwright installed is used. |
| `PDF_POOL_SIZE` | `2` | How many PDFs one instance renders at the same time (1 to 100). More requests wait. |
| `PDF_TIMEOUT_SECONDS` | `30` | A PDF that is not finished after this many seconds is abandoned and answered with an error. |
| `PDF_FONT_PATH` | `Liberation Sans` (bundled) | A font file (TrueType, OpenType, WOFF or WOFF2, at most 32 MiB) for every PDF, for example one with the characters of your script. Read at the first PDF after a restart. |
| `PDF_NO_SANDBOX` | `0` | `1`: start Chromium with `--no-sandbox`. Only for containers without user namespaces; the container image sets it. |
| `SETTINGS_ENCRYPTION_KEY`, `SETTINGS_ENCRYPTION_KEY_FILE` | required | Secret. The key that encrypts secrets stored in settings: the base64 encoding of 32 random bytes (`openssl rand -base64 32`). Changing it makes stored secrets unreadable and signs every user out. |
| `OIDC_ISSUER` | required | The OpenID Connect provider's issuer URL. Its discovery document is at `<OIDC_ISSUER>/.well-known/openid-configuration`. |
| `OIDC_CLIENT_ID` | required | The client id of Tingbok at the provider. |
| `OIDC_CLIENT_SECRET`, `OIDC_CLIENT_SECRET_FILE` | required | Secret. The client secret. Register Tingbok at the provider as a confidential client with the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`. |
| `OIDC_SCOPES` | `openid profile email offline_access` | The scopes requested at sign-in, separated by spaces. Must include `openid`. `offline_access` yields the refresh token that group refreshes need. |
| `OIDC_ADMIN_GROUP` | required | The group whose members are admins, exactly as the provider sends it (case-sensitive; with Keycloak's full group paths, for example `/tingbok/admins`). |
| `OIDC_GROUPS_CLAIM` | `groups` | The claim that holds the user's groups, or a dotted path into nested claims (Keycloak: `realm_access.roles`, or `resource_access.<client>.roles`). |
| `OIDC_GROUPS_SOURCE` | `access_token` | Where the groups claim is read: `access_token` or `id_token` (JWTs, whose signature is checked against the provider's keys), or `userinfo`. |
| `GROUPS_REFRESH_INTERVAL_SECONDS` | `300` (5min) | A user's groups older than this many seconds are refreshed at the provider at their next request. |
| `GROUPS_MAX_AGE_SECONDS` | `86400` (24h) | While the provider cannot be reached, the last groups stay in use until they are this many seconds old. Then the user must sign in again. |
| `GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS` | `14400` (4h) | Every user with an unexpired session has their groups refreshed at the provider this often, even while idle. |
| `AUDIT_RETENTION_DAYS` | unset: entries are kept | Audit entries older than this many days may be purged. The purge command uses it when no age is given. |
| `PLUGIN_UPDATE_CHECK` | `0` | `1`: checks each pinned third-party plugin against its repository once a day (`git ls-remote`: nothing is downloaded or installed) and shows the results on the plugin administration page. |

Signing out of Tingbok ends the Tingbok session only; the session at the provider stays, so the next sign-in may not ask for a password again. Users see every browser they are signed in on (browser, network address, sign-in and expiry) on their Sessions page, and can sign out everywhere else from there.

**Secrets** (`DB_PASSWORD`, `DB_MIGRATE_PASSWORD`, `DB_AUDIT_PURGE_PASSWORD`, `DB_SSL_CA`, `SETTINGS_ENCRYPTION_KEY`, `OIDC_CLIENT_SECRET`, `STORAGE_S3_SECRET_ACCESS_KEY`, `METRICS_TOKEN`) can be given as the variable itself, as a file named in `NAME_FILE`, or as a Docker or Kubernetes secret mounted at `/run/secrets/<name>` (for example `/run/secrets/db_password`). The compose files use Docker secrets.

To check a configuration without starting the app, run `docker compose run --rm app node build/config-check.js`. It lists where each value comes from (never the value) and reports every problem.

#### Node adapter variables

The app runs on `@sveltejs/adapter-node`. These variables are read by the adapter, or by the entry point `build/server.js` that the image starts.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | The port the HTTP server listens on. Read by the entry point. |
| `HOST` | `0.0.0.0` | The address the HTTP server listens on. Read by the entry point. |
| `ORIGIN` | set from `PUBLIC_URL` | Do not set it. The app copies the origin of `PUBLIC_URL` into it at startup, and the adapter uses that origin. |
| `ADDRESS_HEADER` | unset: the address of the connection | The header that carries the client's address, for example `X-Forwarded-For`. Sign-in limits count per this address. Set it only behind a proxy that sets the header itself, so that a client cannot choose its address. A request without the header fails. |
| `XFF_DEPTH` | `1` | Used with `ADDRESS_HEADER=X-Forwarded-For`: how many proxies sit in front of the app. The client address is the entry this many places from the end of the header, because each proxy appends the address it saw. At least 1, and not more than the entries present. |
| `BODY_SIZE_LIMIT` | `512K` | The largest request body accepted: a number with an optional `K`, `M` or `G` suffix (multiples of 1024), for example `2M`. Larger bodies get `413 Payload Too Large`. |
| `PROTOCOL_HEADER`, `HOST_HEADER`, `PORT_HEADER` | unset | The adapter reads them to build a request's origin only when no origin is configured. Here the origin always comes from `PUBLIC_URL`, so they have no effect. |

The adapter's other variables (`SOCKET_PATH`, `KEEP_ALIVE_TIMEOUT`, `HEADERS_TIMEOUT`, `IDLE_TIMEOUT` and `SHUTDOWN_TIMEOUT`) have no effect: the entry point creates its own HTTP server and drains it on `SIGTERM` itself.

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

**Signing in again.** Some plugins ask for proof of who is at the computer before a step such as a signature. Tingbok then sends the user to the provider once more (`prompt=login`, `max_age=0`) and accepts the step for 5 minutes. No further redirect URI is needed, but the provider must really ask for a new sign-in and say in the ID token when it happened (`auth_time`). If it does not, such steps are refused: the user sees why, and the log has a warning "A user could not confirm a step" with the reason. Keycloak does both without any setting.

**Keycloak.** In the realm:

1. Create a client (Client authentication on, Standard flow on) with the redirect URI above. Its secret goes into `OIDC_CLIENT_SECRET`, the issuer `https://<keycloak>/realms/<realm>` into `OIDC_ISSUER`.
2. In the client's dedicated scope, add a mapper "Group Membership" with the token claim name `groups`, and switch on "Add to ID token", "Add to access token" and "Add to userinfo".
3. Decide on "Full group path": on, groups are sent as `/parent/child`; off, only the group's own name is sent. Use the same form in `OIDC_ADMIN_GROUP` and in the access settings of your meeting types. Changing it later changes every group name Tingbok receives, so update those settings at the same time.
4. Leave the `offline_access` client scope assigned (it is by default). Refresh-token rotation ("Revoke Refresh Token" in the realm's token settings) works.

A nightly check runs Tingbok's groups handling and signing in again against a current Keycloak release with this setup.

### Reverse proxy

Put the app behind a TLS-terminating reverse proxy and set `PUBLIC_URL` to the public address. The proxy must forward WebSocket upgrades (`/collab/` for live collaboration, `/live` for pages that update by themselves). `deploy/` has minimal examples for Caddy, nginx, Traefik, Apache httpd and HAProxy; see `deploy/README.md`.

### Running multiple instances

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
- **Heartbeat.** Every `BUS_HEARTBEAT_INTERVAL_SECONDS` (default 5) the instance sends a heartbeat through its own bus connection. If none comes back for `BUS_HEARTBEAT_TIMEOUT_SECONDS` (default 15), or as soon as the connection breaks with an error, the connection counts as dead: `/readyz` fails on that instance, the connection is closed and opened again, and the instance then reads the state it may have missed.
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

An upload is recorded before its bytes are written, and linked only when the change that needs it commits. Two background jobs clean up after failures: uploads that never completed are removed after `STORAGE_PENDING_GRACE_SECONDS` (default 3600), and objects that no record names are removed after `STORAGE_ORPHAN_GRACE_SECONDS` (default 86400). Nothing is removed while a change might still need it. A data export is written to the temporary directory of the instance that builds it (`TMPDIR`, usually `/tmp`) before it goes to the storage, so that directory needs room for the whole file. With S3, large exports are uploaded in parts; add a lifecycle rule to the bucket that aborts incomplete multipart uploads after a day, because an upload cut off by a crash leaves parts behind.

### Backups

Back up the database with `pg_dump` and copy the stored files: the directory of `STORAGE_LOCAL_DIR`, or the bucket. Restore both together, so that every file a restored record names is present. The data export of the administration area (one ZIP with the protocols, attachments, accounts and settings, for reading elsewhere) is not a backup: it leaves out secrets, logs and version histories.

### Upgrading

Upgrades between released versions are rolling: replace instances one at a time. The first new instance migrates the database; the old ones keep working, because a release only adds to the database schema. An old instance whose version the database no longer supports reports not ready on `/readyz` and should be replaced; anything that needs an admin's action is described in the release notes under *Upgrade*.

### Installing third-party plugins

Third-party plugins are compiled into your own image; nothing is installed while the app runs. [Installing plugins](docs/en/installing-plugins.md) describes the whole path:

- **Build:** copy the [example `Dockerfile` and compose file](docs/examples/plugin-build/), set `TINGBOK_VERSION`, name your plugins (git repositories or npm packages) in the `RUN tingbok-build` line, and run `docker compose build && docker compose up -d`.
- **Enable** each plugin on the plugin administration page: a plugin you add starts disabled.
- **Pin** each plugin to a release tag or a commit SHA. The build checks every plugin and stops with the reason when one fails.
- **Update** by editing the `Dockerfile` and rebuilding. `tingbok-build outdated` and `PLUGIN_UPDATE_CHECK` tell you when a newer release exists.

**Trust:** installing a plugin means trusting its code. Its server code runs inside the app's process with the app's privileges; the database role of a plugin limits what its data access can reach, not what its code can do. Install only plugins you trust.

To write a plugin, see [Developing plugins](docs/en/plugin-development.md).

### Printers, calendars, search engines *(planned)*

Network requirements for printers (IPP) and CalDAV servers, and search-engine settings (`SEO_NOINDEX`, `robots.txt`, `sitemap.xml`) will be documented with those features.

### Troubleshooting

- **The container exits at startup with "Invalid configuration":** the lines after it name every missing or invalid variable. Fix them and start again; `config-check.js` (above) shows the same list without starting the app.
- **The container exits at startup with "Could not migrate the database":** the entry's `err` says why. Usually the database is not reachable yet or the migrating login (`DB_MIGRATE_USER`, or `DB_USER`) does not own the schema.
- **`/readyz` answers 503 with `storage` failing:** the local storage directory (`STORAGE_LOCAL_DIR`) is missing or this instance may not write to it. Check that the volume is mounted at that path on every instance, and that the instance's user owns or can write it.
- **`/readyz` answers 503 with `schema` failing:** `migrations-pending` means this instance's migrations are not applied (it should have applied them itself; check its startup log). `code-too-old` means a newer version removed something this one needs: finish the upgrade.
- **The startup log says "Instance time zone UTC (system default…)":** set `TZ` if your meetings happen in another zone.
