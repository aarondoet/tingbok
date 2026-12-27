# ADR 0081: Whoever a plugin's code acts for

- Status: accepted
- Date: 2026-12-27

## Context

Each method of the plugin context that reads or changes protocols took an `actor`, or checked nothing at all. A plugin that forgot the check, or passed the system out of habit, gave a user's click more than the user may do. The exports of plugins left the check to their caller, so each new caller could forget it again. With more exports and more ways to change protocols (B15 to B34), that would get worse.

The owner decided (2026-12-26): installed plugins are trusted and may do critical things, but code that runs for a user can do no more than that user, unless it asks for the system on purpose.

## Decision

**The host keeps the actor per call**, in an `AsyncLocalStorage`. No method and no export takes an actor any more. They answer for the current one.

| Code | Acts for |
| --- | --- |
| Actions, routes, page loads, availability answers | their caller: a user, an API key or a visitor |
| `disclose` of a dataset | the user who exports |
| The exports of another plugin | whoever the calling code acts for |
| The inner code of a wrapped hook point | whoever fired the point |
| The loader of `ctx.cache.cached` | a visitor, because all callers share the value |
| Hooks, events, jobs, the other dataset handlers, `setup` | the system |

**A plugin changes the actor on purpose** with `ctx.asSystem(fn)`, `ctx.asAnonymous(fn)` or `ctx.asUser(id, fn)`. `asUser` uses the user's current groups and works only at system level or for the same user, so a click cannot borrow the rights of somebody else. An account without access gets the rights of a visitor. The change ends with the function, also when it throws. `ctx.actor()` says who it is.

**Reads answer a caller without rights as if the thing did not exist; writes refuse** with `AccessDenied`, which the host answers as 403. An API key reads with its scopes. It cannot change the text of a protocol through a plugin, as before.

**An export that only its caller can judge needs the system level** (`requireSystem`): sending a mail, writing calendar events or search entries, and the ballot engine. The calling plugin checks what its user may do and then uses `asSystem`.

**A hook that gets an actor in its payload** uses `forActor(ctx, actor)` to answer with that actor's rights.

**An audit entry names the current actor.** Only the system may name another one.

Alternatives that were rejected:

- *An actor in every call*: today's form. A forgotten or wrong argument gives rights without a trace in the code.
- *No system level while a user waits*: plugins such as ballots, whose result is written when a user closes a vote, would need a job for each such step.
- *A context object per call* (`ctx.for(actor)`): the exports of other plugins would still not know the actor.

## Consequences

- `asSystem(` in a plugin's source shows every place where it goes beyond its caller, so a review can search for it.
- Code that is started in an action and not awaited keeps the actor of that action.
- A cached value that needs more than a visitor's rights is loaded in `asSystem`, and its caller checks who may see it.
- The test host has `host.as(actor, fn)`. Calls outside of it run as the system, like `setup`.
