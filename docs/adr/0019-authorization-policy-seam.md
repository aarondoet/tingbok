# ADR 0019: Authorization from SSO groups behind a Policy seam

- Status: accepted
- Date: 2026-12-02

## Context

The identity provider already knows who belongs to which group. Duplicating that in the app (local groups, per-user grants) would create a second source of truth. At the same time, the rules may need to become finer later.

## Decision

Meeting types list the SSO groups for each level (`public`, `internal`, `editorial`, `manage`); an empty `public` list means every authenticated user, and `OIDC_ADMIN_GROUP` names the admins. All code asks the `Policy` (`can()` for one resource, `filter()` for queries) instead of inspecting groups. Version 1 rules are declarative and live in code; groups are refreshed from the provider periodically.

## Consequences

- The identity provider stays the single source of truth for who may do what.
- A finer-grained policy can be added later behind the same seam without touching callers.
- A policy matrix test covers every permission for every level and actor kind, and `can` and `filter` agree.
- Per-protocol ACLs, local groups and per-user grants are out of scope for version 1.
