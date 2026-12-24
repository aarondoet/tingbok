# ADR 0023: Group snapshot in the database, refreshed by the app itself under a per-user lease

- Status: accepted (step 5 amended 2026-12-24)
- Date: 2026-12-03

## Context

Tingbok takes every authorization decision from the user's groups at the identity provider (OpenID Connect). The groups arrive as a claim (by default `groups`; a dotted path such as `realm_access.roles` reaches nested claims) in the access token, the ID token or the userinfo response. Several instances serve requests behind a load balancer without sticky sessions, so whatever the app knows about a user's groups must live in the database.

Groups change at the provider while users stay signed in. The app must notice:

- a group that was added or removed, within a few minutes (`GROUPS_REFRESH_INTERVAL_SECONDS`, default 300);
- a revoked user (the provider answers the refresh with `invalid_grant`): the session must end at once, on every instance;
- an unreachable provider (network error, 5xx): users keep the last known groups, but only until `GROUPS_MAX_AGE_SECONDS` (default 86400, 24 hours; originally 3600) after the last successful sync; then the session ends. A scheduled background refresh of all signed-in users keeps idle users' snapshots fresh as well, so a short outage logs nobody out (task P2-16, with the job queue).

Only a refresh-token grant yields fresh claims; better-auth's `getAccessToken` refreshes only expired tokens. Providers such as Keycloak may rotate refresh tokens and treat a reused one as theft, revoking the whole token family. Two requests or instances refreshing one account at the same time would therefore sign the user out.

Verified with better-auth 1.7.29: its `refreshToken` endpoint (`auth.api.refreshToken`) performs the grant and stores the new tokens, but it catches every error and reports `FAILED_TO_REFRESH_ACCESS_TOKEN` (400). The provider's `invalid_grant` cannot be told apart from a network error or a 5xx. better-auth exports the building blocks as public API in `better-auth/oauth2`: `refreshAccessTokenRequest` (the body and headers of the token request, with the configured client authentication), `decryptOAuthToken` and `setTokenUtil` (the encryption it applies to stored tokens, `account.encryptOAuthTokens`). Its `refreshAccessToken` also sends the request, but it cannot be cancelled: a timeout around it would leave the request running, and a provider that still answers it rotates the refresh token while the app has stopped listening.

A first version of this decision held a PostgreSQL advisory lock on a reserved pool connection during the provider call and ran the refresh's queries on further pool connections. Review showed that as many concurrent refreshes as the pool has connections wait on each other forever, and that during an outage every waiting request of one user called the provider again, one after another.

## Decision

**Snapshot tables.** `group (id, name unique, source, first_seen_at, last_seen_at)` (`source` is `sso`), `user_group (user_id, group_id)` (the current snapshot) and `user_group_sync (user_id, refreshed_at, refreshing_until, retry_after)`: the last successful sync (null: never), the end of the lease of a refresh in flight, and the end of the pause after a failed attempt. Group names are used verbatim: exact, case-sensitive, no normalisation. A snapshot is written in one transaction: set `refreshed_at`, bring the profile in line, upsert the `group` rows (setting `last_seen_at`), replace the user's `user_group` rows. If the set changed, the `group.changed` event is emitted in that transaction; a changed name, email or username emits `user.updated`. The first snapshot of a user (the one that sets `refreshed_at` for the first time) emits `user.created` instead, so it is emitted once per user.

**At sign-in** (better-auth's after-hook on the provider callback), the app reads the tokens better-auth just stored, extracts the groups from the configured source and the profile from the verified ID token, and writes the snapshot. A sign-in whose claim was missing or malformed ends on a page that explains it once; the user is signed in without groups.

**Refresh, performed by the app.** A request whose snapshot is older than `GROUPS_REFRESH_INTERVAL_SECONDS` refreshes it before anything else runs:

1. Claim the refresh with one compare-and-set on `user_group_sync` (an upsert, for a user without a row): set `refreshing_until` to now plus the request timeout plus a margin, only if `refreshed_at` is still the value the request read, no other lease is running and no retry pause runs. One request wins: one provider call per interval, whatever the number of instances, and a rotated refresh token is never used twice. No connection is held and no transaction is open while the provider answers. If the instance dies, the lease ends on its own.
2. A request that loses the claim decides on what the winner left: a fresh snapshot, or a refresh in flight (it serves the stored groups; the refresh's result decides, even past the hard maximum), or a retry pause (it serves the stored groups until `GROUPS_MAX_AGE_SECONDS`, then ends the sessions as in step 5).
3. The winner reads the account after the claim (the previous refresh may have rotated the token), decrypts the refresh token, builds the request with `refreshAccessTokenRequest` (the same client settings as sign-in) and sends it through `#lib/server/http/fetch.ts`, which cancels it after the timeout.
4. On success: read the groups from the new token (or from userinfo with that token) and the profile from the new ID token, then write the new tokens (encrypted with `setTokenUtil`) and the snapshot in one transaction. The snapshot's write is a compare-and-set on the lease and on `refreshed_at`, and clears the lease; if a sign-in wrote a newer snapshot meanwhile, only the tokens are stored. The tokens are stored even when the groups cannot be read, because the provider may have rotated the refresh token.
5. `invalid_grant` (or no stored refresh token or account): delete every session of the user. The other sessions depend on the same refresh token and are equally dead; sessions live in the database and the cookie cache is off, so this takes effect on every instance at the next request. A page request is sent to the sign-in page with a message that the provider no longer confirms the account; other requests continue signed out (a protected remote function answers 401) and leave the session cookie in place, because the user does not see their answer. The next page request that brings a cookie whose session no longer exists clears it and goes to the sign-in page with a neutral message (`signed-out`: the session has ended), once per browser. This also covers a browser that was signed out from another one. The sign-in page itself only clears the cookie.
6. Any other failure: keep the snapshot, log a warning, give up the lease and set `retry_after` to now plus the refresh interval, at most 60 seconds, so an unreachable provider is not asked by every request. Once `GROUPS_MAX_AGE_SECONDS` have passed since `refreshed_at`, end the sessions as in step 5; the sign-in page then says that the provider could not be reached for a while. An unexpected error (not the provider) is raised after the tokens are stored and the lease is given up.

**Claims.** Token sources (`access_token`, `id_token`) must be JWTs whose signature verifies against the provider's JWKS (found through its discovery document) and whose issuer matches; the ID token's audience must be the client. An opaque token or a failed verification is logged as an error with a readable message and yields no groups (fail closed). An array of strings is the expected claim, a single string counts as one group, and a missing or malformed claim means no groups. Entra ID's group overage (the claim replaced by a reference) is treated as a missing claim.

**Server requests** the app makes itself (discovery, JWKS, userinfo, the token request) go through `#lib/server/http/fetch.ts`, with a timeout and without following redirects. The provider is an endpoint the admin configured and is often in a private network, so it will stay exempt from the private-address guard that later joins that module.

## Consequences

- The provider can be down without signing anyone out for up to `GROUPS_MAX_AGE_SECONDS`, while a revocation takes effect at the next check.
- The app depends on better-auth's `better-auth/oauth2` exports and reads the token response itself (OAuth 2.0 fields). The integration tests run the whole flow against the mock provider, and a nightly job against a real Keycloak, so a change in either shows up there.
- A refresh costs no extra pool connection while the provider answers, and concurrent requests never wait for it: during a refresh they see the previous snapshot, for at most the lease (timeout plus margin). During an outage the provider is asked at most once per retry pause per user.
- A cancelled token request may still have been processed by the provider. With refresh-token rotation, the next refresh then sends the old token and the provider rejects it: the user signs in again. That is the only way a timeout can sign someone out.
- Groups are never copied into the better-auth session. Each request reads the snapshot and puts it into `event.locals.user.groups`; only the permission policy may look at it.
- Changing the stored tokens outside better-auth means later better-auth releases that change how tokens are stored must be checked against this module (`src/lib/server/auth/groups.ts`).
