# ADR 0012: Stateless instances

- Status: accepted
- Date: 2026-12-02

## Context

The app must run as several identical instances against one database and one storage, behind a plain load balancer without sticky sessions, so it can scale and be upgraded without downtime.

## Decision

No instance holds state that affects correctness or visible behaviour:
- rate limits are counted in PostgreSQL;
- caches hold only immutable data, or are invalidated over the bus from every write path and have a short TTL;
- time-based work (rules, reminders, locks, cleanup) is a keyed job in the queue, never a timer;
- mutual exclusion uses PostgreSQL (row locks, advisory locks, unique constraints, compare-and-set);
- real-time fan-out goes through the `Bus` interface;
- files go to shared storage;
- schema changes are backwards compatible across one release (expand/contract);
- delivery is at least once, so handlers are idempotent.

## Consequences

- Any instance can serve any request; instances can be added, removed and replaced one at a time.
- Multi-instance tests (several instances on one database) prove each shared behaviour, and the end-to-end smoke suite also runs through two instances behind a round-robin proxy.
- Some conveniences (in-memory caches, timers) are not available and need their database-backed equivalents.
