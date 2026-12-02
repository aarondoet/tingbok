# Stateless instances

Several identical instances run against one database and one storage, behind a plain load balancer without sticky sessions. Therefore:

- **No in-process state that affects correctness or visible behaviour.** Forbidden: in-memory rate limiters, sessions, queues, schedulers (`node-cron`, `setInterval` for business logic), debounce or throttle timers for business logic, singletons that assume "only me".
- **Rate limits** are counted in PostgreSQL. Per-connection WebSocket flow control may be local; anything keyed by user, IP, token or route is shared.
- **Caches** only for immutable or content-addressed data, or with invalidation on the bus from every write path plus a short TTL as a safety net (plugin enablement, settings, permissions, meeting-type definitions).
- **Time-based work** (rules, reminders, locks, recurrence, token expiry, cleanup) is a keyed job in the queue, never a timer. A debounce is a job with a singleton key and `startAfter` on a `stately` queue.
- **Mutual exclusion** uses PostgreSQL: row locks, advisory locks, unique constraints, compare-and-set. Never a process-local mutex.
- **Real-time fan-out** between instances goes through the `Bus` interface, never a transport directly. A WebSocket is bound to one instance, but no state exists only there.
- **Files** go to shared storage; the local disk is scratch space only.
- **Delivery is at least once**, so handlers (hooks, webhooks, mail, calendar sync, print) are idempotent or deduplicate on an event key.
- **Verify it:** anything touching shared state gets a multi-instance test (two or more instances on one database; see the `multi-instance-test` skill).
