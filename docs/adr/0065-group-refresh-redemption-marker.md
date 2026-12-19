# ADR 0065: A refresh that may have redeemed the refresh token is not taken over

- Status: accepted
- Date: 2026-12-19

## Context

The app refreshes a user's groups with the provider's rotating refresh token (ADR 0023). A refresh claims a lease on `user_group_sync` (`refreshing_until`), calls the provider, then stores the rotated tokens and the snapshot in one transaction.

A refresh that runs past its lease (the request timeout plus a margin) still holds the stored refresh token. A second request then finds the lease expired, claims it and redeems the same token. The provider treats the second use as reuse and revokes the whole token family, so every session of the user ends with `invalid_grant`. The e2e app refreshes every two seconds, which makes this visible under load: the todos journey failed on that path in CI, and a test in `groups.integration.test.ts` reproduces it deterministically.

## Decision

1. **A claim records a redemption.** The claim sets `redeeming_since` with the lease. The column is cleared when the holder releases the lease (a failure, a rejection, a missing account) and when the holder stores the rotated tokens.
2. **A takeover is refused while the marker is set.** A claim succeeds only when no lease is live and no redemption is marked. A lease that ends without a release is therefore not taken over: the holder may already have rotated the token.
3. **The stored snapshot serves the request**, as with a live lease. Once the snapshot passes `GROUPS_MAX_AGE_SECONDS` the sessions end, as with any stale snapshot.

The column is an expand-only migration (`20261219193949_group-refresh-redemption`): nullable, no backfill.

## Consequences

- A refresh that stalls past its lease no longer ends the user's sessions.
- If an instance dies during the provider call, the marker stays set and the user's sessions end at the hard maximum instead of at the next refresh. The provider's answer for that token is unknown, so this is the explicit outcome; re-signing in restores access.
- A failed provider call (timeout, outage) still releases the lease and clears the marker, as before, so recovery is unchanged. A timed-out call that did rotate the token can still fail the next redemption at the provider. That case is not covered by this decision.
- No public API or plugin contract changes.
