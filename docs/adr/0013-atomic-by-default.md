# ADR 0013: Atomic by default

- Status: accepted
- Date: 2026-12-02

## Context

Crashes, restarts and concurrent requests must never leave the database inconsistent, and nothing that must happen (a webhook, a mail, a calendar update) may be lost when a process dies right after a commit. File storage is not transactional with the database.

## Decision

- Every state change is one transaction; invariants are enforced by the database (foreign keys, unique, check and exclusion constraints).
- Concurrent writers are serialised with row locks, advisory locks or compare-and-set.
- Side effects go through a transactional outbox: the change and its events (and jobs) commit together, and a dispatcher delivers them afterwards.
- File data never goes into the database. Files go to storage with a `stored_file` reference row whose state (`pending`, `committed`, `deleting`) and cleanup jobs make storage eventually consistent: a row never points to a missing committed file.
- Non-idempotent external calls (printing) record their intent first and handle ambiguous outcomes explicitly.

## Consequences

- No inconsistent state, even on crashes.
- External effects happen after commit, at least once; their handlers deduplicate.
- Binary encodings that are not files (the collaboration log) are stored as `bytea`.
