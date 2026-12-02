---
paths:
  - "src/lib/server/**"
  - "drizzle/**"
---

# Database, atomicity and storage

- **One transaction** for every operation that changes more than one row, or a row plus an invariant. Invariants are enforced by the database (foreign keys, unique, check and exclusion constraints, partial unique indexes), not only in code.
- **Concurrent writers** are handled with row locks (`SELECT … FOR UPDATE`), advisory locks (`pg_advisory_xact_lock`) or compare-and-set (`UPDATE … WHERE version = $n`). Never read-then-write without protection.
- **Side effects go through the transactional outbox.** A state change inserts its events and jobs in the same transaction (pg-boss `send` with the transaction's `db`); a dispatcher delivers them after commit (hooks, webhooks, mail, calendar sync, print). Nothing external happens inside a transaction, and nothing that must happen is lost if the process dies after commit.
- **No file data in the database.** Files go to storage; the database holds a `stored_file` reference row (id, storage key, state, size, sha256, mime, owner). The Yjs update log and compacted states are `bytea` and are fine.
- **Storage writes:** (1) insert `stored_file` as `pending` and commit; (2) write the bytes to a temporary key; (3) move atomically to the final key; (4) in the business transaction, link the reference and set `committed`. Deletion marks the row `deleting`; a cleanup job removes the object, then the row. A file is never deleted before its row says so, and a row never points to a missing committed file.
- **Non-idempotent external calls** (printing) record intent before the call and handle an ambiguous outcome explicitly.
- **Migrations** are forward-only and expand/contract: a release only adds or relaxes schema; destructive changes ship in a later release with an upgrade note in the changeset. Migrations are transactional where PostgreSQL allows it and run under an advisory lock (see the `add-migration` skill).
- **Queries:** `db.query` first; raw SQL only with a `// raw-sql: <reason>` comment (see `code-style.md`).
