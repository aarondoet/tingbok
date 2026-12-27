# ADR 0085: Form posts of other servers to plugins

- Status: accepted
- Date: 2026-12-27

## Context

Plugins take webhooks on their routes. SvelteKit refuses every form post whose `Origin` is not the app's own, and also one without an `Origin`, before the app sees it. Slack commands, Twilio and Mailgun send forms without an `Origin`, so they could never reach a plugin. SvelteKit can only trust named origins or switch the check off; it has no exception for a route or for a missing header.

## Decision

The app checks the origin itself (`src/lib/server/http/origin.ts`), with SvelteKit's rule, and switches SvelteKit's check off with `csrf.trustedOrigins: ["*"]`. Remote functions are not affected: SvelteKit checks them in any case.

One exception (owner, 2026-12-27): a request **without** an `Origin` passes when it goes to an active plugin route declared `auth: "public"` or `"token"`. Browsers always send `Origin` with a post to another website, so a forged request never lacks it. As a second safeguard, a request that the rule would refuse never counts as the signed-in user, whatever cookie it carries.

Alternatives that were rejected:

- *Keeping the check*: form webhooks would stay impossible, and a plugin author could not see why.
- *Exempting these routes fully*, also for posts of other websites: useful for forms on another homepage, but every plugin would have to protect its route against abuse by itself.

## Consequences

- The app is responsible for the rule. A unit test compares it with SvelteKit's own function for every method, type and origin, so an upgrade that changes the rule fails the test. An end-to-end test checks the built app.
- The check runs after the plugins' activation is read, because the exception depends on the active routes, and before the session is loaded.
- A route with a `permission` keeps refusing such requests.
