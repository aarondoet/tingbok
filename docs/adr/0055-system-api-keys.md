# ADR 0055: System API keys hold their scopes on every meeting type

- Status: accepted
- Date: 2026-12-15

## Context

Integrations need to call the instance's API without a person behind them. The first API keys are system keys: admins create several named keys, each with its own permissions, and the keys belong to no user. A user-owned key, which would take the owner's SSO groups, is deferred.

The policy decides for users by their groups and for anonymous visitors and the system by fixed rules. A key has neither groups nor an owner, so it needs its own rule. The key's secret must never be stored, and a key that is revoked or expired must stop working on every instance at once.

## Decision

- **The actor.** A key authenticates as `{ kind: "token", id, scopes }`. `scopes` is the set of permissions the key was given, closed under the registry's implications (a scope that implies another grants it too). The actor has no groups, no admin flag and no sign-in state.
- **The rule.** A key holds a permission on every meeting type exactly when that permission is in its closed scope set. A global permission is then decided by the permission's own rule with no user; a type-scoped permission additionally needs a known meeting type. The scope list is the only lock: there are no per-type grants.
- **Reserved permissions.** `core:token.manage` and `core:token.create` cannot be held by a key (`NOT_FOR_KEYS`), so a key can never create or revoke keys.
- **Storage.** The keys live in the `api_key` table: a SHA-256 hash of the secret (unique), the first characters for display, the scopes as a non-empty array, the creator (cleared when that user is deleted), creation, expiry, revocation and last use. The secret is shown once, at creation.
- **Own create and verify.** The `@better-auth/api-key` package is used only for its hasher (`defaultKeyHasher`). Its endpoints are not registered: its verification deletes expired keys and applies a default rate limit, and its creation cannot join our transaction. Our `verifyApiKey` refuses a key that is unknown, revoked or expired, and otherwise records the use with a guarded write (`WHERE revoked_at IS NULL`) in a transaction with the `core:token.used` audit entry.
- **Audit.** Creation, revocation and every use are audited. Creation and revocation share a transaction with their change; a revocation that changes nothing writes no entry.
- **Expiry.** A key expires at an instant chosen by an admin: never, 30, 90 or 365 days from now, or the end of an explicit date in the instance's time zone. Expiry and revocation are read at every use, so they take effect on every instance without a cache.

## Consequences

- A key is as broad as its scopes on all types. An admin who wants a key to read internal text of one type only has to wait for per-type grants, which need a new access model and an ADR of their own.
- Every API request with a key writes an audit entry, so the audit chain's advisory lock is taken per use. This is accepted for now; if it becomes a bottleneck, the entries can be aggregated per key and hour without changing the actor model.
- Keys are accepted only on plugin routes that declare the `token` auth mode. Core routes stay session-only until a later task decides otherwise.
- Keys are not yet rate limited. The limiter must be shared across instances (it lives in PostgreSQL), so it is a separate task.
- Changing the actor's shape, or letting a key hold a reserved permission, is a decision for the owner.

Related: [ADR 0054](0054-plugin-actor-permission-check.md) (plugins asking the policy about an actor).
