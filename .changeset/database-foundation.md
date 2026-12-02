---
"tingbok": minor
---

Added the database: every instance now brings the PostgreSQL schema up to date when it starts, one instance at a time, and exits with a readable log entry if it cannot. `node build/migrate.js` does the same on demand.

Added `GET /readyz`, which answers 200 when the instance can take traffic (the database answers and its schema matches this version) and 503 otherwise, naming the failing check. Use it as your load balancer's readiness check.

Added the optional `DB_MIGRATE_USER` and `DB_MIGRATE_PASSWORD` settings for a separate login that owns the schema and migrates it, so the login that serves requests (`DB_USER`) gets no rights to change the schema. Added `DB_POOL_MAX` (default 10), the most database connections each instance opens.

Upgrade: the database must be reachable when an instance starts, and `DB_USER` (or `DB_MIGRATE_USER`, when set) must own the schema. With the multi-instance compose example, the separate `migrate` service is gone; the instances migrate themselves.
