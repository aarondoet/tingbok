---
"tingbok": minor
---

Added the bus that lets instances tell each other about changes. Every instance now keeps one extra database connection for it, which `/readyz` and `/metrics` report: `/readyz` fails on an instance whose bus connection stops answering, and shows `degraded` (still ready) while the database's notification queue fills up. New optional settings: `BUS_HEARTBEAT_INTERVAL_SECONDS` (default 5), `BUS_HEARTBEAT_TIMEOUT_SECONDS` (default 15) and `BUS_QUEUE_USAGE_WARN` (default 0.5).

Upgrade: the bus needs a direct database connection. If a transaction pooler such as PgBouncer sits in front of the database, set `DB_BUS_HOST` and `DB_BUS_PORT` to the database itself; an instance that cannot connect its bus logs why and exits. Plan one more connection per instance.
