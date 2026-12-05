# ADR 0027: Observability: request IDs, redacted logs and a token-protected metrics endpoint

- Status: accepted
- Date: 2026-12-05

## Context

Several identical instances run against one database and one storage. An operator needs to answer three questions: which instance and which request produced a log line, whether an instance can take traffic, and what the instance is doing. The logs are JSON lines from pino (decided 2026-12-02). Secrets must never reach them. Metrics must not become shared state, which the rules forbid for anything that affects behaviour.

Two constraints shaped the choices. A request ID must be attached to every line logged during the request, including lines written deep inside asynchronous calls, and must not leak between concurrent requests. And the metrics endpoint must not be a second way into the data: it exposes counts and states, never document text or secrets.

## Decision

**Request context.** Each request runs inside a context kept by Node's `AsyncLocalStorage` (`src/lib/server/request-context.ts`). The first request hook (`src/lib/server/requests.ts`) sets it. The request ID is the caller's `X-Request-Id` when it has the format of a generated ID (letters, digits, `.`, `_`, `-`; at most 64 characters), otherwise a new UUIDv7. The response carries it in `X-Request-Id`.

**Log lines.** The pino logger adds `instance` (the process's `INSTANCE_ID`, or a random UUIDv7 chosen at startup) and `requestId` (inside a request) to every line through a `mixin`. Keys named like credentials (`authorization`, `cookie`, `password`, `secret`, `token`, the OIDC token names) are redacted at the first four levels of an object. The request line records the method, the route pattern (never the URL, which can contain tokens), the status and the duration. Probe routes (`/healthz`, `/readyz`, `/metrics`) log at debug.

**Readiness.** `/readyz` adds a `storage` check. For the local backend it confirms that the directory exists and that the process may write to it (`access(2)`), without writing a probe file. For S3 it reports `unknown`. Bus checks join with the bus (P2-11).

**Metrics.** `/metrics` renders the Prometheus text format (0.0.4): build information, process uptime, the readiness result per check, the shared job queue (`queued`, `active`, `dead`), and the number and summed duration of requests by route pattern and status. The request counters live in the process. They describe the instance and change no behaviour, so they are not shared state. Every instance reports its own; the queue numbers are the same on all of them.

The endpoint exists only when `METRICS_TOKEN` is set; otherwise it answers 404. A request must present the token as `Authorization: Bearer <token>`. The two digests are compared with `timingSafeEqual`. A wrong or missing token gets 401 with a `WWW-Authenticate` challenge. The token is a secret, configured like the others (`SECRET_NAMES`, `_FILE`, `SECRETS_DIR`).

## Consequences

- An operator can follow one request through the logs of one instance, and tell the instances apart, with no extra tooling. Logs stay JSON, so existing log pipelines keep working.
- A request ID identifies a request in the logs. A caller may choose its own well-formed ID, so an ID is not proof of where a request came from; the audit log keeps the record of who did what.
- `/metrics` tells the operator about the state of the instance and the queue, and nothing about the content. A scraper that holds the token can see the route patterns in use and the counts, which is accepted.
- Counters reset when a process restarts, as with any process-local metric. Scrapers must treat them as counters that can reset.
- The bus series (heartbeat round trip, reconnects, queue usage, messages per channel) and the bus checks in `/readyz` arrive with the bus (P2-11). They will use the same endpoint and the same token.
- The redaction list is a list of key names, not a scan of values. A secret stored under another key name is not redacted by it. The configuration never logs secret values, and `Secret` values print as `[redacted]`, which is the stronger guarantee.
