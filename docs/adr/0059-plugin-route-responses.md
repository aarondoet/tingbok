# ADR 0059: Plugin route handlers receive path parameters and may return their own response

- Status: accepted
- Date: 2026-12-15

## Context

A plugin's HTTP routes (`ctx.routes`) were built for JSON APIs. A handler received only the validated input (the query string for `GET`, the JSON body otherwise), and its return value was always sent as JSON with status 200, or 204 when it returned nothing. The host matched a route's `:parameters` but did not pass them on.

The calendar plugin's subscription feed (an iCalendar file, `text/calendar`) needs three things the contract did not offer: the token in the path (`feed/<token>.ics`), a `Content-Type` other than JSON, and a `304 Not Modified` answer to `If-None-Match`, which needs the request's headers and an `ETag` on the response.

## Decision

- **Handlers receive their context.** A route handler's context gains `params` (the values of the path's `:parameters`) and `headers` (the request's headers), next to the transaction and the actor.
- **A handler may return a `Response`.** The host sends a returned `Response` as it is: its status, headers and body. Its output schema is not applied, because it is not JSON. Returning a value keeps the existing rules: validated against `output` and sent as JSON, or 204 for `undefined`.
- **Authentication is unchanged.** A `public` route still runs for anyone, a `token` route still needs a verified bearer token, and a permission route still checks the permission first. A handler that serves a public secret in its path (the feed token) checks that secret itself and answers 404 for an unknown one, so the answer does not reveal whether a token exists.
- **The SDK change is additive.** Existing handlers keep working. The calendar plugin, the only one that uses the new answer, moves from 0.1.0 to 0.2.0 under the rule for 0.x plugins (any change to its API takes a minor bump).

## Consequences

- A plugin can serve any representation it needs (a file, a feed, a redirect) through the same route declaration, permission and transaction as its JSON routes. The host still checks the route, validates its input and runs the handler in the plugin's transaction.
- A handler that returns a `Response` owns its status and headers. The host does not add the `Content-Type` of a JSON answer, so a handler that sends a body must set one.
- The OpenAPI document (P9-4) lists such a route with its generic body, because the response has no schema. Plugins that want a documented representation declare it in the text of their route guide.
- The contract grows by two context fields and one return form. Revisit it if plugins need streaming bodies or request bodies in other forms than JSON.
