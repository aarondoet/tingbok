# ADR 0007: Collaboration on a thin WebSocket server, synchronised between instances through PostgreSQL

- Status: accepted
- Date: 2026-12-02

## Context

Live collaboration needs a server in the message path: every update must be attributed to the authenticated user, checked against permissions (read-only participants may not write), passed through plugin hooks and stored durably. Several identical app instances run behind a load balancer, so clients of one protocol may be connected to different instances, and every instance must see the same document.

## Decision

Collaboration runs on a thin WebSocket server (`ws` with the Yjs sync protocol) inside the app's custom Node entry. Each accepted update is appended to a durable update log in PostgreSQL and announced to the other instances through the transport-agnostic `Bus` interface (version 1 uses PostgreSQL `LISTEN/NOTIFY`). Instances catch up from the log when a notification is missed.

## Consequences

- Attribution, permission checks, read-only enforcement and hooks sit in the message path.
- No sticky sessions are needed; any instance can serve any protocol.
- The log is compacted periodically; attribution survives compaction.
- The bus is at-most-once, so clients and instances re-read versioned state after reconnects.
