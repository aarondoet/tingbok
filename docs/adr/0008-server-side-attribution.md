# ADR 0008: Authorship is attributed on the server per authenticated connection

- Status: accepted
- Date: 2026-12-02

## Context

The app shows who wrote what, per character, and keeps a history. Yjs identifies edits by a `clientID` that the client chooses, so a client could claim someone else's edits.

## Decision

Authorship is recorded by the server: for every update accepted on an authenticated connection, the server records the inserted and deleted ranges with that connection's user and the time, in an attribution store kept alongside the document. Client-supplied identities are never used for attribution.

## Consequences

- Attribution cannot be forged by a modified client.
- Blame works for the current text and for any earlier version, and survives log compaction.
- Updates that do not come through an authenticated connection (system edits) are attributed to the system actor.

## Amendment (2026-12-10)

Blame at an earlier version is deferred to the history task. The attribution store answers for the current text, which survives compaction. An earlier version needs the deleted text it contained, and compaction and Yjs garbage collection remove that text. See the attribution store entry in `docs/decisions.md`.
