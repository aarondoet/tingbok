# ADR 0025: Background jobs in PostgreSQL with pg-boss, installed by the migrating login

- Status: accepted
- Date: 2026-12-05

## Context

Tingbok runs as several identical instances on one PostgreSQL database (ADR 0012, stateless instances). Some work must happen later and exactly once across all instances: the daily audit purge, the background refresh of group snapshots, and, later, the side effects of committed changes (hooks, webhooks, mail, calendar sync, printing). The work must not be lost when an instance stops, and a job must not run when the change that enqueues it rolls back.

Verified with pg-boss 12.40.1 on PostgreSQL 19 and the drizzle-orm `1.0.0-rc.6` adapter:

- `send(name, data, { db: fromDrizzle(tx, sql) })` enqueues inside the caller's Drizzle transaction. The job is invisible before commit and gone after a rollback.
- Workers claim jobs with `SKIP LOCKED`; two workers on one queue deliver each job once.
- The `singletonKey` deduplicates only on queues whose policy limits it (`stately` here). On the default `standard` policy, two sends with one key create two jobs.
- Cron schedules are stored in the database (`pgboss.schedule`) and fired by the instance that runs maintenance, so they fire once across instances. The schedule takes an IANA time zone.
- pg-boss creates its schema, its queues and their partitions with DDL. `createQueue` creates a partition table. Nothing in the normal runtime (fetching, completing, retrying, maintenance) needs DDL.
- pg-boss's queue names accept letters, digits, hyphens, periods, underscores and slashes, not colons.
- pg-boss's queue counters are refreshed by its monitor, not on each read; live counts need the job states.
- `@opentelemetry/api` is a peer dependency that pg-boss imports statically, so it stays external in the bundle (docs/dependencies.md).

The privilege model of ADR 0022 says the login that serves requests should have no DDL rights, while the migrating login owns the schema.

## Decision

**The engine.** pg-boss 12 (`pg-boss` in `devDependencies`, bundled; `@opentelemetry/api` in `dependencies`). Its schema is `pgboss`. Its own pool is small (4 connections). The `Jobs` interface (`src/lib/server/jobs/types.ts`) hides it; `src/lib/server/jobs/boss.ts` is the only module that imports pg-boss.

**Names.** A job is named `<namespace>:<name>/<job>` (`core:audit/purge`). Its queue is the same name with the colon replaced by a period (`core.audit/purge`); the dead-letter queue is `<queue>.dead`.

**Installation by the migrating login.** At every startup, after the core migrations, each instance installs the queue as the login that owns the schema: `DB_MIGRATE_USER` when set, otherwise `DB_USER`. The installation runs under the advisory lock `JOBS_INSTALL_LOCK` on one connection, so instances take turns. It creates the schema and every queue and its dead-letter queue, with their policies and retry settings. When `DB_MIGRATE_USER` is a different login, the installation then grants `DB_USER` `USAGE` on the schema, `SELECT, INSERT, UPDATE, DELETE` on its tables, `USAGE, SELECT` on its sequences and `EXECUTE` on its functions. The grants are repeated on every start, after the queues exist. The runtime pool is `DB_USER` and runs no DDL.

**Policies.** Definitions declare a retry policy (`limit`, `delaySeconds`, `backoff`, optional `maxDelaySeconds`), whether they are `keyed` (then the queue uses the `stately` policy, so a `singletonKey` deduplicates), a concurrency per instance (default 1), and an optional cron schedule with an IANA zone. A failed job is retried by pg-boss according to its policy and then moved to its dead-letter queue.

**Enqueueing.** `enqueue(name, data, { tx, delay, singletonKey })`. With `tx`, the job is enqueued inside the caller's transaction. `delay` is a `Temporal.Duration` in time units only, passed as `startAfter`.

**Workers and schedules.** The instance mode comes from `WORKER_ONLY` and `WORKER_DISABLED` (`config.workers.mode`). `all` (the default) and `only` start the queue with workers, maintenance and the schedule; `disabled` starts an enqueue-only connection (no maintenance, no schedule, no workers). A definition with a `schedule` is scheduled by a working instance (`pgboss.schedule`, upserted at each start); a definition without one is unscheduled, so removing a setting removes its schedule.

**Core jobs.** `core:audit/purge` runs every day at 03:30 in the instance zone (`30 3 * * *`, from `getTimezone()`), and only while `AUDIT_RETENTION_DAYS` is set. Its handler calls `purgeAuditDays()`, which connects as the audit purge login, the only login that may delete audit entries (ADR 0024).

**Readiness.** `/readyz` gains a `jobs` check: `unknown` before the queue started on this instance, `fail` when the live counts cannot be read, otherwise the numbers of queued, active and dead-lettered jobs. Readiness fails only on `fail`.

**Shutdown.** `server/index.ts` handles `SIGTERM` and `SIGINT`: it stops listening, runs the app's drain (`src/lib/server/shutdown.ts`: the queue stops with a 30-second drain timeout, then the database pool closes), and exits with 0 on success or 1 on failure. A second signal, or a drain that takes longer than 60 seconds, exits with 1. `WORKER_ONLY` instances do not listen. The entry shares the app's lifecycle through a global symbol (`server/lifecycle.ts`), like the upgrade handler (ADR 0002).

**Delivery.** Delivery is at least once: a handler must be idempotent. A job whose instance dies while it runs is retried once its lease (pg-boss's `expireInSeconds`, 15 minutes by default) expires.

## Consequences

- The app login can enqueue inside its transactions, which is what the outbox and the group refresh need, without DDL rights. The privilege map of ADR 0022 does not cover the `pgboss` schema, which is granted by the installation instead.
- A deployment with a separate migrating login needs that login to create the `pgboss` schema the first time (the schema is owned by that login from then on).
- Workers run in the same process as the web server by default. A dedicated `WORKER_ONLY` instance is the way to separate them; at least one instance of a deployment must run jobs.
- Live counts read the `pgboss.job` table directly, which the app login may read because of the grants above. `/readyz` runs this grouped count on every request, so its cost grows with the queue; it is the first thing to check when readiness slows down.
- A job's effects must be idempotent, and any job that runs for longer than the drain timeout may run twice.
- Queue options are fixed when a queue is first created. pg-boss's `create_queue` does nothing for an existing name, so the installation leaves existing queues unchanged. A change to a definition's policy, dead-letter queue or retry settings needs a deliberate change to the live queue (pg-boss's `updateQueue` for the retry settings, deleting and recreating the queue for the policy) and a note in the changeset; it does not happen by itself. Changing the shape of a job's data is the job's own compatibility problem.
- The design is revisited if pg-boss stops supporting PostgreSQL 19 or if queue throughput becomes a limit; the `Jobs` interface keeps the replacement local to `jobs/boss.ts` and `jobs/install.ts`.
