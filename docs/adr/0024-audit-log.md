# ADR 0024: A hash-chained audit log kept by database triggers, purged only by its own login

- Status: accepted
- Date: 2026-12-03

## Context

Tingbok records security-relevant actions (sign-ins, sign-outs, failed sign-ins, group changes, access-list changes, later publishing, plugin and settings changes) in an audit log. The log must:

- be written in the same transaction as the change it describes, so an entry exists exactly when the change committed;
- show tampering: a changed, removed or inserted entry must be detectable (`verify()`);
- stay one linear record while several instances append at the same time;
- be append-only for the login that serves requests: it may add and read entries, never change or delete them;
- keep secrets out of entries;
- allow old entries to be deleted on purpose. Some organisations must keep records, others must delete personal data after a period. Entries are kept until an admin purges them; an optional retention period (`AUDIT_RETENTION_DAYS`, off by default) sets the age the purge uses and, once the job queue exists, lets a daily job purge automatically.

Verified with better-auth 1.7.29: sessions are created by better-auth itself during the provider callback, outside any transaction the app controls, and its `session.create.after` hook runs only after the session's write has committed (`queueAfterTransactionHook`). App code therefore cannot write the sign-in entry in the session's transaction.

Without a separate migrator login, `DB_USER` migrates and owns every table, so privileges alone cannot stop it from changing the log: an owner may always update and delete.

The order of entries must be unambiguous. The primary key is a UUIDv7 from `uuidv7()`, which is monotonic only within one database backend, and the entry's time comes from the writer's clock; neither is guaranteed to follow the order in which appends take their lock.

## Decision

**Table** `audit_log (id, seq, at, actor_kind, actor_id, action, target_kind, target_id, metadata jsonb, ip inet, user_agent, request_id, prev_hash, hash)`. `actor_kind` is `user`, `token`, `system`, `plugin` or `anonymous` (a failed sign-in has no known user). `action` is `namespace:verb`, for example `core:auth.login`. `seq` is the position in the chain, a unique `bigint` from the sequence `audit_log_seq`.

**The database keeps the chain.** A `BEFORE INSERT` trigger (`audit_log_append`) on every row:

1. refuses transactions that are not `READ COMMITTED` (only that level sees an entry another transaction committed while this one waited for the lock);
2. takes the transaction-level advisory lock `8388077803380304642` ("tingbok" and 2; `AUDIT_LOCK` in `#lib/server/audit/chain.ts`), held until commit, so appends from all instances are serialised;
3. sets `seq` from the sequence, `prev_hash` to the newest entry's `hash` (64 zeros for the first entry) and `hash` to `audit_row_hash(...)`: SHA-256 (hex) over a JSON array of every column and `prev_hash`, with the time as microseconds since the epoch so that the session time zone does not matter.

Whatever an insert says for these three columns is replaced, so no writer, core or plugin, can append a wrongly linked entry. The cost: audited transactions are serialised from their first audit entry to their commit, so they must stay short.

**Sign-ins** are recorded by an `AFTER INSERT` trigger on `session` (`audit_session_login`): a session is created only by signing in, so the trigger writes `core:auth.login` (the user, the session, its address and browser) in the session's own transaction. An address that is not a valid IP address is left out.

**Append-only for everyone but the purge.** A statement trigger (`audit_log_guard`) rejects every `UPDATE` and `TRUNCATE`, and every `DELETE` unless `current_user` is the login recorded in the one-row table `audit_purge_login`. Every migration run writes that row from the configuration: `DB_AUDIT_PURGE_USER`, else `DB_MIGRATE_USER`, else `DB_USER`. With a separate migrator login, the app login gets `SELECT, INSERT` on `audit_log` and `SELECT` on `audit_purge_login`; a separate purge login gets `SELECT, INSERT, DELETE` on `audit_log`, `SELECT` on `audit_purge_login` and `USAGE` on the sequence. With one login for everything, that login may purge; the trigger still stops ordinary code from changing entries, and the chain shows any change made around it.

**Writing entries.** `appendAudit(tx, entry)` (`#lib/server/audit/log.ts`) inserts one entry in the caller's transaction, with `at` from an injectable clock. Metadata passes through `redact()`: every field whose name contains the word password, passphrase, passwd, secret, token, key, apikey, cookie, credential(s) or authorization, and every `Secret`, becomes `[redacted]`, at any depth. Core's actions have one helper each in `#lib/server/audit/core.ts`: `core:auth.logout` (with ending the session, in one transaction), `core:auth.login-failed`, `core:user.groups-changed` (before and after, names only, actor `system`), `core:session.ended-others` and `core:meeting-type.access-changed` (the four lists before and after; called by the meeting type admin).

**Failed sign-ins.** Every answer of the provider callback that ends without a session is recorded as `core:auth.login-failed` with the reason: the `error` of the redirect (better-auth's code or the provider's, such as `access_denied`; at most 100 characters), `rate-limited` for better-auth's limiter, or `status-<n>`. There is no change to record it with, so it is written on its own; if that write fails, the failure is logged and the visitor still gets the answer. A sign-in whose groups claim was missing created a session and is not a failure.

**Verification.** `verifyAuditChain(db)` reads the log in one `REPEATABLE READ` snapshot, in `seq` order and in batches, recomputes each hash with `audit_row_hash()` and reports the first entry whose hash does not match (`hash`: the entry was changed), whose `prev_hash` is not the previous entry's hash (`link`: an entry before it was removed or changed), or, for the oldest entry, whose `prev_hash` is not the anchor (`anchor`: entries were removed from the start).

**Purging.** `purgeAudit(db, { before })`, run as the purge login, takes the append lock and deletes the entries from the oldest up to the first entry written at or after `before`, so no newer entry is removed even if times are out of order. The newest entry always stays, so the purge's own entry links to the remaining chain. In the same transaction it appends `core:audit.purged` with the cutoff, the count and the anchor: the `prev_hash` the remaining chain starts with. `verifyAuditChain` takes the anchor from the newest purge entry (or the genesis hash when there is none). `node build/audit-purge.js [--older-than-days N]` runs it; without the option it uses `AUDIT_RETENTION_DAYS`, and with neither it deletes nothing.

## Consequences

- Entries cannot be lost or forged by a bug in app code, and the sign-in entry is atomic with the session even though better-auth owns that write.
- The hash is defined once, in SQL; `verify()` uses the same function. Changing what the hash covers needs a new function and a way to verify old entries.
- Every audited transaction holds a global lock from its first entry to its commit. Long transactions that audit early slow down every other audited write.
- Appending in `REPEATABLE READ` or `SERIALIZABLE` transactions fails; audited work runs in the default `READ COMMITTED`.
- Truncating the end of the log (removing the newest entries) is not detectable by the chain alone.
- The job queue adds a daily job that purges with `AUDIT_RETENTION_DAYS` through the same function, connecting as the purge login.
- Plugins write entries through the same `appendAudit` (their `Audit` context), so the guard and the chain cover them too.
