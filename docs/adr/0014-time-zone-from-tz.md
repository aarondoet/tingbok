# ADR 0014: The instance time zone comes from TZ; lookups go through getTimezone

- Status: accepted
- Date: 2026-12-02

## Context

Meetings happen at local wall-clock times, and reminders, rules and calendar entries need instants. Organisations using one instance meet in one zone; per-protocol zones would add complexity without a real need, but a plugin may know better for some protocols or users.

## Decision

The instance zone comes from the optional `TZ` variable (an IANA id, validated at startup; an invalid value stops the app) and otherwise from the system's default zone, which is UTC in the container image. Protocols and meeting types have no zone of their own. Every zone lookup goes through `getTimezone(context)`, which asks the `time.timezone` resolve hook first (plugins may return a zone per protocol, type or user) and falls back to the instance zone. The resolved zone and its source are logged at startup.

## Consequences

- Wall-clock values stay wall-clock; instants are derived when needed.
- All instances of a deployment must resolve the same zone, so multi-instance deployments set `TZ` explicitly.
- A keyed reconcile job recomputes derived instants, so a changed zone converges without a restart.
- Only the time-zone module reads `TZ` (lint rule).
