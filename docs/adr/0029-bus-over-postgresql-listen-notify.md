# ADR 0029: A transport-agnostic bus, first over PostgreSQL LISTEN/NOTIFY

- Status: accepted
- Date: 2026-12-06

## Context

Instances are stateless and identical (ADR 0012), but some of them keep a copy of something another instance can change: the cached access lists of the meeting types, later the plugin registry, settings, and the rooms of the collaborative editor. They need a cheap way to say "this changed" and "this was just typed" to each other. The channel does not have to be reliable: everything it announces can be read again from the database.

PostgreSQL is already the one shared service. Verified with postgres.js 4.2 on PostgreSQL 19:

- `pg_notify` inside a transaction delivers at commit and never for a rollback. Notifications of one transaction keep their order; identical notifications of one transaction may merge.
- `sql.listen` keeps one dedicated connection, re-issues `LISTEN` after it reconnects and calls `onlisten` for each channel. It cannot see a connection that silently stops (a dropped network path): nothing errors and nothing closes.
- A payload is limited to 8000 bytes. Notifying transactions take a database-wide lock at commit. The notification queue is drained only when every listening session has read it, and a full queue makes notifying transactions fail at commit.
- A transaction-pooling proxy (PgBouncer) breaks `LISTEN`.

## Decision

**A seam.** Everything outside `src/lib/server/bus/` uses the `Bus` interface from `bus/index.ts` (`publish(tx, …)`, `publishNow`, `subscribe`, `onResync`, `health`, `close`). `createBus(config)` is the one place that picks the transport. The Postgres implementation, `bus/postgres.ts`, is the only file that sends `pg_notify` or listens; lint rules ban `pg_notify`, `LISTEN`, `UNLISTEN` and the driver's `listen` everywhere else, and ban importing `bus/postgres.ts` from outside the bus directory. Replacing the transport is a deviation and is asked first.

**Contract.** A message is delivered only if its transaction commits. Delivery is at most once and best effort, so correctness never depends on a message: handlers are idempotent, and `onResync` handlers re-read versioned state. Payloads are at most 7000 bytes of UTF-8 and are references (ids, keys, versions), never data. Every message carries its origin instance id; subscribers that already applied their own change locally pass `ignoreOwn`.

**Wire format.** One PostgreSQL channel per bus channel (`tingbok_bus_cache`, `_collab`, `_plugin`). The notification payload is `<instance id>:<payload>`; instance ids never contain a colon.

**Connection and liveness.** One dedicated connection per instance, to `DB_BUS_HOST`/`DB_BUS_PORT`, running nothing but `LISTEN`. Every `BUS_HEARTBEAT_INTERVAL_SECONDS` the instance sends a heartbeat on a private channel (named from a hash of its instance id, so no other instance receives it) and reads it back on the listening connection. It also samples `pg_notification_queue_usage()`. Without a heartbeat for `BUS_HEARTBEAT_TIMEOUT_SECONDS`, or at once when the driver reports a connection error (since 2026-12-26), the connection counts as dead (`health().state` is `disconnected`), it is closed and opened again, and every resync handler runs once it listens again. The timer guards a connection; it is not business logic.

**Resync.** `onResync` handlers run after the first connect and after every reconnect, whichever way it came about (the driver's own reconnect, or the heartbeat's). `createBus` resolves only once the instance is listening, so a handler is always added to a connected bus; a handler added to a bus that is alive also runs once, soon after it is added, so it never depends on having been registered before the first connect.

**Health and readiness.** `degraded` (the notification queue at or above `BUS_QUEUE_USAGE_WARN`) logs a warning and shows in `/readyz` and `/metrics`, but the instance stays ready: the queue is shared by the whole database, so failing on it would take every instance out of rotation at once. `disconnected` fails `/readyz` on that instance, which then leaves rotation until the connection is back.

**Cache helper.** `cached(key, loader, { invalidatedBy })` keeps a per-process cache whose entries name `cache`-channel topics (plain strings). A writer publishes the topic in its transaction; every instance, the writer's too, drops the entries that name it when the transaction commits. All entries are dropped on every resync, and each has a time to live (30 seconds unless given) as a safety net.

## Consequences

- Known limits, stated in the README's hosting section: notifying commits are serialised by the database; a listening session that stays in a long transaction pins the notification queue, and once it is full every notifying transaction fails at commit; hot standbys cannot `LISTEN`; messages in flight during a failover are lost (resync covers it); the bus needs a direct database connection, not a transaction pooler.
- A bus that cannot connect at startup stops the instance (exit code 1), like the database and the job queue.
- Another transport (an outbox with polling, a message broker) can replace `postgres.ts` without touching callers, as long as it meets the contract above.
