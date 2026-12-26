---
name: multi-instance-test
description: Write a test that runs two or more app instances on one database to prove that a feature is correct without process-local state (rate limits, jobs, caches, collaboration, publishing).
---

# Write a multi-instance test

Read `.claude/rules/stateless-instances.md` first. Files go in `tests/multi-instance/` and run with `npm run test:multi-instance` (CI job `test:multi-instance`). They use the same PostgreSQL fixture as integration tests.

1. **Start the instances** with the multi-instance harness: each instance is a separate process of the built server on its own port, all with the same configuration and one scratch database (`useTestDatabase()`).
2. **Drive both:** send requests alternately to instance A and B, or open one WebSocket to each.
3. **Assert the shared behaviour**, for example:
   - a rate limit of N per minute: N requests spread over A and B pass, the next one fails on either;
   - a job enqueued twice from A and B runs exactly once;
   - a cache: a write on A is visible on B within one bus round trip;
   - collaboration: an edit on A reaches a client on B; awareness too;
   - concurrent publish on A and B: exactly one wins, the other gets a conflict;
   - plugin enable on A is effective on B.
4. **Crash cases** where relevant: kill an instance mid-operation (`SIGKILL`) and assert the other completes or recovers it (outbox, storage cleanup).
5. Use bounded waits (poll with a deadline), never fixed sleeps.

The harness (`tests/multi-instance/harness.ts`) provides:

- `startInstances(count, database, env)`: processes of `build/server.js`, one port each, one shared storage directory (override with `STORAGE_LOCAL_DIR`), stopped after the file. They migrate at startup under the migration lock.
- `startProxy(instances)`: a round-robin HTTP proxy like a load balancer without sticky sessions. It skips an instance that refuses connections, answers 502 when none is left, and adds `x-instance: <index>` to responses.
- `kill(instance, signal = "SIGKILL")` and `restart(instance)`: crash an instance and bring it back on its old port.
- For a process you start yourself, take its port from `reservePort()` (`tests/helpers/ports.ts`), as the harness does.
- `until(check, timeout)`: a bounded poll instead of a sleep.

`npm run test:multi-instance` builds first (with the test routes); CI uses the `app-build` artifact. Queue schedules fire once a minute at the earliest: to test a cron job, set its row in `pgboss.schedule` to `* * * * *` (see `storage-jobs.test.ts`) and poll. Existing files show the patterns: `ratelimit.test.ts` (shared limit), `bus.test.ts` (cache invalidation), `auth.test.ts` (sessions), `migrate.test.ts` (migration once), `storage-jobs.test.ts` (cron once, cleanup after a crash), `harness.test.ts` (the harness itself).
