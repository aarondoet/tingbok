# ADR 0097: Signing in again to confirm a step

- Status: accepted
- Date: 2026-12-28

## Context

A signature needs more than an open session: anybody at an unlocked computer could give it. Tingbok has no passwords of its own; people sign in at the operator's identity provider. Plugins had no way to ask for that again.

## Decision

**The provider confirms the user, strictly** (owner decision). The browser goes to the provider with `prompt=login` and `max_age=0`. The ID token that comes back must be about the account of this session, belong to this attempt (`nonce`, PKCE) and say when the user signed in (`auth_time`). Only a time after the start of the attempt counts, with 60 seconds of leeway for the clocks. A provider that leaves `auth_time` out or ignores the request confirms nobody, and the page and the log say why.

**It belongs to the session and counts for 5 minutes.** The session row holds the time (`confirmed_at`), so every instance knows it, and it ends with the session. Another browser of the same user has confirmed nothing.

**No new session starts.** An ordinary second sign-in through better-auth would replace the session, the stored tokens and the groups, also when somebody else signs in at the provider. The attempt is therefore the app's own small authorization-code flow, built from the functions better-auth exports. It comes back to the callback that is already registered. What belongs to the attempt is sealed in a cookie with the settings encryption key; its `state` tells the answer from an ordinary sign-in.

**Plugins ask `ctx.auth.confirmedUntil()`** in the action that needs the proof, and lead to `confirmPath(returnTo)` when there is none. It answers only for a signed-in user in the request that user sent: a job, a hook, the system or an API key can never confirm.

Alternatives that were rejected:

- *Accepting the step with a mark when the provider does not confirm the time*, and *a dialog without a new sign-in*: rejected by the owner. Such signatures prove less.
- *A second redirect URI for this purpose*: every operator would have to change the client at the provider.

## Consequences

- Operators whose provider does not send `auth_time` cannot use plugins that ask for this. The README names the requirement; a nightly test covers Keycloak.
- A successful or failed attempt is in the audit log (`core:auth.confirmed`, `core:auth.confirm-failed`).
- The number of attempts is limited to 10 for each user in 10 minutes.
