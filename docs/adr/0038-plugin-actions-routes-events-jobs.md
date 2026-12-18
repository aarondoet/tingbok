# ADR 0038: Plugin actions, routes, events and jobs

- Status: accepted
- Date: 2026-12-07

## Context

A plugin's server entry registers what the host and the browser use: actions (functions the browser calls), HTTP routes (for external APIs, webhooks and feeds), events (for webhooks and other subscribers) and jobs (background work). Each must be checked by the host: names must be well formed, a second registration must not silently replace the first, a disabled plugin's registrations must do nothing, and every call must check a permission before it reads or writes.

Three facts constrain the design:

- The outbox names events `<namespace>:<name>` (ADR 0030), and the plugin outbox checks the same format (ADR 0036). Webhook subscriptions, however, name a plugin's event `<namespace>:<name>/<event>`, so the format needs a `/<event>` part for plugin events. The core `event_outbox` check already accepts it.
- API tokens do not exist yet (they are built with the REST API), and webhook delivery does not exist yet either.
- Actions are registered at runtime in `setup`, so the build cannot read their names or schemas from the code. The typed client therefore needs the names and schemas declared in the entry itself.

## Decision

**Actions.** `defineServer({ actions, setup })` declares each action by name with its `input` schema and an optional `output` schema. `setup` defines each action with `ctx.actions.define(name, { permission, handler })`; a name outside the declaration is refused. The browser and the host call an action through the `callPluginAction` remote command with `{ plugin, name, input }`. The call validates the input, checks the action's permission, and then runs the handler in one transaction on the plugin's connection. An unknown or inactive action is invalid input. An action with `audit: true` is refused at registration, because its audit entry cannot be written atomically with the plugin's change (core's audit log is not reachable from a plugin's role).

**Typed client.** The host generates `src/lib/plugin-runtime/generated/plugin-actions.ts` from the configured plugins (`scripts/plugin-actions.ts`, run before the type check). The file augments the SDK's `PluginActions` interface with each server entry's declared actions, so `pluginActions(id)` (host code and the browser) is typed by the declaration. Each call goes through `callPluginAction`.

**Routes.** `ctx.routes.add(method, path, route)` declares a route under `/api/v1/plugins/<namespace>/<name>/<path>`, mounted by one catch-all route. A route authenticates by its declaration: a `permission` (the signed-in user must hold it), `auth: 'public'`, or `auth: 'token'`. A token route admits the bearer token that `verifyApiToken` resolves; until the API token subsystem exists, no token is valid and such routes answer 401. Input is validated with the route's schema (a query string for GET, the JSON body otherwise), and the handler runs in one transaction on the plugin's connection. When two routes match, the one with more literal segments wins. An unknown or inactive route answers 404. Two routes of one plugin with the same method and shape are refused.

**Events.** `ctx.events.define(name, schema)` names the event `<plugin>/<name>`. `emit(tx, payload)` validates the payload and inserts the event into the plugin's `_outbox` in the caller's transaction, so it exists only if the change commits. The relay (ADR 0036) moves it to the core outbox, where the outbox dispatches it. Defining an event subscribes the webhook subsystem to it: `core:webhooks` is an outbox handler that acknowledges the events it receives, and the webhook delivery (P9-6) replaces its body.

**Jobs.** `ctx.jobs.define(name, handler)` names the job `<plugin>/<name>`, a keyed queue job with the host's default retry policy. `enqueue(name, payload, { key, startAfter })` accepts only the plugin's own jobs. A job whose plugin is inactive does nothing when it runs.

**Registrations.** The registrations are configuration, built the same way on every instance from the plugins' setup. Every lookup checks that the plugin is active, so a disabled plugin's actions, routes, jobs and events do nothing. `forget(plugin)` drops a plugin's registrations before its setup runs again.

## Consequences

- A plugin author declares actions in `defineServer` and types their handlers from the declaration. This changes the plugin contract, so the public API snapshot (P3-11) must record it and the plugin's version must follow the bump rules.
- The generated declarations must exist before the type check. `npm run check` generates them; a plugin added to `plugins.config.ts` changes the generated file.
- Action permissions are checked in the handler, not by the remote wrapper: the remote command declares that each action checks its own permission. Each action's permission is declared with the action.
- Actions with `audit: true` cannot be registered until their audit design (for example an audit outbox event) is decided. This is a known gap.
- **Status:** token routes admit a bearer token once the API key subsystem (P9-5) verifies it, and webhook events are delivered by the webhook subsystem (P9-6). Both were stubs when this decision was written: token routes answered 401 and the webhook stub only acknowledged events.
- Event names contain `/`. Subscriptions in webhooks and the outbox use the same names, and the outbox check accepts both the core and the plugin form.
- The registrations only run once the plugin registry applies an enablement (P3-9). Until then they are exercised by tests, as the plugin runtime's other parts are.
