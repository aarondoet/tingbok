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
- An OpenID Connect provider for sign-in, for example Keycloak *(sign-in is planned)*.
- For several instances: shared storage, either S3-compatible or a volume mounted on every instance *(storage is planned)*.

### Quick start with Docker Compose

```sh
git clone https://github.com/aarondoet/tingbok.git && cd tingbok
mkdir -p secrets
openssl rand -base64 24 > secrets/db_password
openssl rand -base64 32 > secrets/settings_encryption_key
docker compose up -d
```

Then open <http://localhost:3000>. `docker-compose.yml` runs the app with PostgreSQL 19; add `--profile mail` for a Mailpit test mail server on <http://localhost:8025>. The image tag is chosen with `APP_VERSION` (default `latest`, the newest release).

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
- `SETTINGS_ENCRYPTION_KEY`: 32 random bytes in base64 (`openssl rand -base64 32`). Keep it safe; changing it makes stored secrets unreadable.
- `TZ`: the time zone for meetings and reminders, for example `Europe/Berlin`. Without it, the container's zone (UTC) is used.

**Secrets** (`DB_PASSWORD`, `DB_SSL_CA`, `SETTINGS_ENCRYPTION_KEY`) can be given as the variable itself, as a file named in `NAME_FILE`, or as a Docker or Kubernetes secret mounted at `/run/secrets/<name>` (for example `/run/secrets/db_password`). The compose files use Docker secrets.

To check a configuration without starting the app, run `docker compose run --rm app node build/config-check.js`. It lists where each value comes from (never the value) and reports every problem.

### Single sign-on *(planned)*

A walkthrough for a generic OpenID Connect provider, with Keycloak as the worked example (group mapper, `offline_access`), and notes for other providers will follow.

### Reverse proxy

Put the app behind a TLS-terminating reverse proxy and set `PUBLIC_URL` to the public address. The proxy must forward WebSocket upgrades (used for live collaboration). `deploy/Caddyfile` is a minimal Caddy example.

### Running several instances

Any number of identical instances can run against one database: no sticky sessions, no instance affinity. `docker-compose.replicas.yml` shows two instances behind a round-robin Caddy proxy, after a one-off `migrate` service:

```sh
docker compose -f docker-compose.replicas.yml up -d
```

- Give every instance **identical configuration**, including `TZ`.
- Run migrations once per upgrade with `node build/migrate.js` (the `migrate` service does this) before starting the new instances.
- Shared storage and the database bus connection *(planned)*: details follow with those features.

### Backups

Back up the database with `pg_dump` and copy the file storage *(planned)*. There is no separate export.

### Upgrading

Upgrades between released versions are rolling: start the `migrate` service of the new version, then replace instances one at a time. A release only adds to the database schema; anything that needs an admin's action is described in the release notes under *Upgrade*.

### Printers, calendars, plugins, search engines *(planned)*

Network requirements for printers (IPP) and CalDAV servers, installing third-party plugins, and search-engine settings (`SEO_NOINDEX`, `robots.txt`, `sitemap.xml`) will be documented with those features.

### Troubleshooting

- **The container exits at startup with "Invalid configuration":** the lines after it name every missing or invalid variable. Fix them and start again; `config-check.js` (above) shows the same list without starting the app.
- **The startup log says "Instance time zone UTC (system default…)":** set `TZ` if your meetings happen in another zone.
