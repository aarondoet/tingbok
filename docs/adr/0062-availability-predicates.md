# ADR 0062: Availability predicates for navigation

- Status: accepted
- Date: 2026-12-19

## Context

A navigation item of a plugin may show only to some users. The printer's jobs page is useless to a user who may not print on any printer, but the item's condition (`navItem.when`) is a synchronous client predicate, and the app shell that renders the navigation has no plugin component mounted to ask anything. The shell's own data comes from the root layout's server load, which already computes the administration sections the user may open on the server. A plugin could not reach that data, and the host must not learn plugin names.

## Decision

1. **`ctx.availability.define(name, predicate)`** in a server entry declares a yes-or-no answer. The predicate gets the actor (`{ kind, id? }`) and may be asynchronous. The registration key is `<plugin>/<name>`; a name must be a lowercase word, and a second definition of the same name is refused.
2. **The root layout evaluates the answers** of the active plugins for a signed-in user on each request and sends them in its data. A visitor gets none. A predicate that throws or does not answer `true` counts as unavailable, and its failure is logged with its key only.
3. **`ctx.availability(name)`** in a client entry returns a reactive condition for the plugin's own answer. The browser keeps the answers in a reactive store that the root layout updates on every navigation. An unknown name is unavailable.
4. The condition is only a convenience: the actions the link leads to still check the actor on the server.

## Consequences

- An additive change to the public server and client contexts. The plugin's public exports do not change, so no API snapshot follows from it.
- Predicates run on every navigation of every signed-in user, so they must stay cheap; the printer's predicate reads the printer settings once per request.
- The answers are computed per request on the server, so a plugin that changes its answer (for example, a printer added by an administrator) shows on the next navigation, with no push.
- Another plugin's answers are not readable from the client, so a plugin cannot hide its navigation item from the state of a different plugin without asking for its own answer.
