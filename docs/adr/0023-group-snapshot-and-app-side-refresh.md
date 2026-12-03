# ADR 0023: Group snapshot in the database, refreshed by the app itself under a per-account lock

- Status: accepted
- Date: 2026-12-03

## Context

Tingbok takes every authorization decision from the user's groups at the identity provider (OpenID Connect). The groups arrive as a claim (by default `groups`; a dotted path such as `realm_access.roles` reaches nested claims) in the access token, the ID token or the userinfo response. Several instances serve requests behind a load balancer without sticky sessions, so whatever the app knows about a user's groups must live in the database.

Groups change at the provider while users stay signed in. The app must notice:

- a group that was added or removed, within a few minutes (`GROUPS_REFRESH_INTERVAL_SECONDS`, default 300);
- a revoked user (the provider answers the refresh with `invalid_grant`): the session must end at once, on every instance;
- an unreachable provider (network error, 5xx): users keep the last known groups, but only until `GROUPS_MAX_AGE_SECONDS` (default 3600) after the last successful sync; then the session ends.

Only a refresh-token grant yields fresh claims; better-auth's `getAccessToken` refreshes only expired tokens. Providers such as Keycloak may rotate refresh tokens and treat a reused one as theft, revoking the whole token family. Two requests or instances refreshing one account at the same time would therefore sign the user out.

Verified with better-auth 1.7.29: its `refreshToken` endpoint (`auth.api.refreshToken`) performs the grant and stores the new tokens, but it catches every error and reports `FAILED_TO_REFRESH_ACCESS_TOKEN` (400). The provider's `invalid_grant` cannot be told apart from a network error or a 5xx. better-auth exports the building blocks as public API in `better-auth/oauth2`: `refreshAccessToken` (the token request with the configured client authentication; it throws the provider's error response or the network error), `decryptOAuthToken` and `setTokenUtil` (the encryption it applies to stored tokens, `account.encryptOAuthTokens`).

## Decision

**Snapshot tables.** `group (id, name unique, source, first_seen_at, last_seen_at)` (`source` is `sso`), `user_group (user_id, group_id)` (the current snapshot) and `user_group_sync (user_id, refreshed_at)` (the last successful sync). Group names are used verbatim: exact, case-sensitive, no normalisation. A snapshot is written in one transaction: upsert the `group` rows (setting `last_seen_at`), replace the user's `user_group` rows, set `refreshed_at`. If the set changed, the `group.changed` event is emitted in that transaction. The first snapshot of a user (the insert of the `user_group_sync` row) also emits `user.created`, so it is emitted once per user.

**At sign-in** (better-auth's after-hook on the provider callback), the app reads the tokens better-auth just stored, extracts the groups from the configured source and writes the snapshot. A sign-in whose claim was missing or malformed ends on a page that explains it once; the user is signed in without groups.

**Refresh, performed by the app.** A request whose snapshot is older than `GROUPS_REFRESH_INTERVAL_SECONDS` refreshes it before anything else runs:

1. Take a session-level advisory lock keyed by the account, on a connection reserved for the refresh, then compare `refreshed_at` with the value read before the lock. If another request or instance has refreshed in the meantime, use its result: one provider call per interval, whatever the number of instances, and a rotated refresh token is never used twice.
2. Decrypt the stored refresh token and call the provider with better-auth's `refreshAccessToken`, using the same client settings as sign-in.
3. On success: store the new tokens (encrypted with `setTokenUtil`) in `account`, read the groups from the new token (or from userinfo with that token), then write the tokens and the snapshot in one transaction. The final write is a compare-and-set on `refreshed_at`. The lock is released afterwards; it is held outside any transaction, so no provider call runs inside a transaction.
4. `invalid_grant` (or no stored refresh token): delete every session of the user. The other sessions depend on the same refresh token and are equally dead; sessions live in the database and the cookie cache is off, so this takes effect on every instance at the next request. A page request is sent to the sign-in page with a "your session has ended" message; other requests continue signed out (a protected remote function answers 401).
5. Any other failure: keep the snapshot, log a warning and try again at the next request. Once `GROUPS_MAX_AGE_SECONDS` have passed since `refreshed_at`, end the sessions as in step 4.

**Claims.** Token sources (`access_token`, `id_token`) must be JWTs whose signature verifies against the provider's JWKS (found through its discovery document) and whose issuer matches; the ID token's audience must be the client. An opaque token or a failed verification is logged as an error with a readable message and yields no groups (fail closed). An array of strings is the expected claim, a single string counts as one group, and a missing or malformed claim means no groups. Entra ID's group overage (the claim replaced by a reference) is treated as a missing claim.

**Server requests** the app makes itself (discovery, JWKS, userinfo) go through `#lib/server/http/fetch.ts`, with a timeout and without following redirects. The provider is an endpoint the admin configured and is often in a private network, so it will stay exempt from the private-address guard that later joins that module.

## Consequences

- The provider can be down without signing anyone out for up to `GROUPS_MAX_AGE_SECONDS`, while a revocation takes effect at the next check.
- The app depends on better-auth's `better-auth/oauth2` exports and on the shape of the error that `refreshAccessToken` throws (the provider's JSON error body or a network error). The integration tests run the whole flow against the mock provider, and a nightly job against a real Keycloak, so a change in either shows up there.
- A provider call runs while the refresh holds the advisory lock on one reserved connection (no transaction is open). Concurrent requests of the same user wait for it. If the process dies, its connection closes and PostgreSQL releases the lock. Calls have a timeout, so a hung provider holds the lock for at most that long; during an outage, each request of a stale user tries again.
- Groups are never copied into the better-auth session. Each request reads the snapshot and puts it into `event.locals.user.groups`; only the permission policy may look at it.
- Changing the stored tokens outside better-auth means later better-auth releases that change how tokens are stored must be checked against this module (`src/lib/server/auth/groups.ts`).
