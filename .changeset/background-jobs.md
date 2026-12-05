---
"tingbok": minor
---

Added background jobs. Tingbok now keeps its jobs in the database and runs each one once, whichever instance is free. The audit purge runs every day at 03:30 in the instance's time zone when `AUDIT_RETENTION_DAYS` is set, so old entries are removed without anyone running the command.

New optional settings: `WORKER_ONLY=1` makes an instance run jobs without serving web traffic, and `WORKER_DISABLED=1` makes it serve web traffic without running jobs. Unset, an instance does both. An instance drains on `SIGTERM`: it stops accepting requests, lets running jobs finish for up to 30 seconds, and exits with code 0. `/readyz` reports the job queue.

Upgrade: the job queue lives in a new `pgboss` schema, which the instance creates when it starts. If you set `DB_MIGRATE_USER`, that login must be allowed to create a schema in the database the first time. Nothing else changes for you.
