---
paths:
  - "src/**"
---

# Permissions

- **Ask the policy, never inspect groups.** Every check goes through `can(actor, permission, resource)` or `filter(actor, permission)` with `filterCondition()` for list queries (or `requirePermission()` in remote functions and routes), all in `src/lib/server/permissions/`. Code never looks at SSO group names itself (lint rule `tingbok/no-group-checks`).
- Access is configured per meeting type from SSO groups, with four levels: `public`, `internal`, `editorial`, `manage`. An empty `public` list means every authenticated user. `OIDC_ADMIN_GROUP` names the admins.
- **Fail closed:** an unknown permission or a missing resource denies.
- **Server-side always.** UI hiding is a convenience; the server checks every read and write. A confirmation dialog never replaces a check.
- **A new permission** is registered with its rule, label and any implications (in `core.ts` for core; implications are declared on the target, inside the owner's namespace) and adds rows to the policy matrix test (permission × level × expected, for user, token, anonymous, system and admin actors). `can` and `filter` must agree on every row.
- **Access lists change only with `invalidateTypeAccess(tx)`** in the writing transaction, so every instance's cache drops them when it commits.
- Security-relevant writes emit audit events.
