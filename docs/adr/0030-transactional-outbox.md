# ADR 0030: A transactional outbox with per-handler deliveries

- Status: accepted
- Date: 2026-12-06

## Context

Side effects of a change (hooks, webhooks, mail, calendar sync, printing) must not happen inside the database transaction of the change, and must not be lost when the process dies after the commit. They also must not happen when the transaction rolls back. Several identical instances share one database (ADR 0012), and delivery to a handler can fail independently of delivery to another. The job queue (ADR 0025) can enqueue inside a caller's transaction, retries with backoff and moves exhausted jobs to a dead-letter queue, but a dead-letter queue lives inside pg-boss's tables and cannot be joined to the event that caused it.

## Decision

**Tables.** `event_outbox` holds an event (id, name `namespace:event`, JSON payload, creation time, and `dispatched_at`, null until fanned out). `outbox_delivery` holds one row per event and handler (state `pending`, `delivered` or `dead`; failed attempts; last error), unique on event and handler, deleted with its event.

**Emitting.** `emit(tx, { name, payload })` inserts the event and enqueues the dispatcher job `core:outbox/dispatch` with the singleton key `dispatch`, both in the caller's transaction. A rolled-back transaction therefore leaves neither.

**Dispatching.** The dispatcher claims undispatched events with `FOR UPDATE SKIP LOCKED` in batches of 100, so instances share the backlog. In one transaction it inserts one delivery per registered handler of the event, enqueues one keyed job `core:outbox/deliver` per delivery (singleton key: the delivery id) and sets `dispatched_at`. An event without handlers is only marked dispatched. A schedule runs the dispatcher every minute as a safety net, because a wake-up deduplicated against a job that already read the table, or lost with a stopped instance, would otherwise wait for the next emit.

**Delivering.** The deliver job loads the delivery and runs its handler outside any transaction. A delivery that is not `pending` is skipped, so a repeated job does not repeat a finished effect. On success the delivery becomes `delivered`. On failure the attempt count and error are recorded and the error is rethrown, so the queue retries (8 retries, 30 seconds, doubling, up to one hour). On the last attempt the delivery becomes `dead`. A handler that is not registered on the instance fails like any other (a handler registered later, or on another instance, succeeds on a retry).

**At least once.** An instance that dies after the handler's effect but before `delivered` is recorded leaves the delivery `pending`; the queue retries the job and the handler runs again with the same event id, which handlers use to deduplicate.

**Redelivery.** `redeliver(deliveryId)` sets a dead delivery back to `pending` and enqueues its job in one transaction; `deadDeliveries()` lists them. This is a server-side function; the administration page that uses it comes with the admin area.

**Handlers.** Handlers register at startup in a registry (`outboxHandlers`) with a name and the event names they receive. The registry is static configuration that every instance builds identically; it holds no shared state. A handler's name keys its deliveries and is never renamed.

**Retention.** `core:outbox/cleanup` runs daily and deletes events dispatched more than seven days ago that have no delivery that is not `delivered`. Events with a `pending` or `dead` delivery stay.

## Consequences

- Hooks, webhooks, mail, calendar sync and printing can emit inside their transaction and handle after the commit, with a retry, a dead letter and an admin redelivery that are queryable in the database.
- The existing typed seams (`auth.login`, `user.*`, `group.changed`) still only log. The hooks engine connects them with `emit`.
- A dead delivery needs an administrator: nothing retries it automatically, and the last error stays with it.
- Events that have handlers cost two inserts and one job per delivery. A very high event rate would make the dispatch batch and the job queue the limits; the `Bus`-style replacement of this transport is not needed for that.
- The retry policy is one for all handlers, fixed when the queue is first created (ADR 0025). A handler that needs another policy would need its own job queue.
