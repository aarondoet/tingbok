# ADR 0061: The client address reaches actions and routes

- Status: accepted
- Date: 2026-12-17

## Context

A plugin action or route runs in the database transaction with the actor's kind and id, never the request. Limits per caller need more than that: the anonymous search limit counted every visitor in one bucket, because nothing reached the handler that tells two anonymous callers apart. The core already reads the address for the audit log and the API (`event.getClientAddress()`).

## Decision

1. **`ActionContext.clientAddress?: string`** (and so `RouteContext`) carries the address the call came from, when the host knows it: page loads (signed-in and public), `callPluginAction` from a browser, and plugin HTTP routes. It is absent for system calls and jobs.
2. **It is for limits per caller, never for access decisions.** Permissions still come from the actor, the policy and the resource.
3. **Plugins key their limits on it when they need one** (`ctx.rateLimit.consume` with a key that includes the address). An unknown address falls back to one shared counter that the plugin names itself.

## Consequences

- An additive SDK change to a public context. No plugin export changes, so no API snapshot or version bump follows from it.
- Behind a load balancer the address is what the adapter reports (the same value the audit log records); a proxy that hides the client makes every caller share one address, which is the fallback behaviour.
- Rate-limit counters stay in PostgreSQL, so the per-address limit holds across instances.
