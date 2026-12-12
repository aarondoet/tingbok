# ADR 0033: The hooks engine: modes, ordering, error policies and how events reach the outbox

- Status: accepted
- Date: 2026-12-06

## Context

Core and plugins extend behaviour through named hook points. Four modes exist: `before` (a handler may patch the payload or veto the action), `after` (a handler runs once the change has committed), `wrap` (around-advice) and `resolve` (the first handler that answers wins). Before this decision the SDK declared the hook types, the outbox (ADR 0030) delivered events at least once, and several core seams only logged: `auth.login`, the `user.*` events and `group.changed`. The permission policy had a deny-only stub, and `getTimezone()` had no plugin resolver.

Four questions were settled with the project owner before the engine was written:

- **`permission.check` is synchronous.** The permission policy (`can`, `filter`, `accessLevel`) is synchronous and builds SQL conditions, so a deny-only hook cannot await. Its handlers return `false` to deny or `undefined` to leave the decision to the rule; the SDK type has no promise for this point.
- **`group.changed` carries the change of one user:** `{ userId, groups, added, removed }`, matching what the groups snapshot knows at the moment it writes.
- **`auth.login` is recorded by the database.** Sessions are created by better-auth after its own transaction has committed, so application code has no transaction to write the event in. A trigger on the session's insert writes the outbox row in the same transaction, as the sign-in audit entry does (ADR 0024).
- **Plugins can fire their own points.** The SDK's `Hooks` gains `run`, so the plugin that defines a point (`defineHook`) can fire it.

## Decision

### Modes and what `run` returns

- `before` handlers run in order. Each returns an optional partial patch, merged into the payload for the next handler; `undefined` and `null` change nothing. A `HookAbort` vetoes the action and stops the later handlers.
- `after` handlers are not called by the action. The action records its event with `run(point, payload, { tx })`, in the transaction that makes the change. The outbox delivers it after commit, to one outbox handler per registration, at least once. Each handler receives a frozen copy of the payload.
- `wrap` handlers nest around the function they wrap: the first in order is the outermost. Each receives `next(payload?)` and the payload.
- `resolve` handlers run in order; the first result that is not `undefined` is the value.
- `run` picks the mode from the point's declared modes. A point that declares several modes is chosen by the options: a transaction means `after`, an `inner` function means `wrap`. A point without declared modes is a resolve point when a handler resolves it, otherwise a before point.

### Ordering

Core's handlers come first. Then the active plugins in dependency order, as the plugin registry resolves them. Within a plugin, `priority` (lower first, default 0) and then registration order decide. A plugin that is not active has no hooks running: its handlers are skipped at call time, and at delivery time for `after`.

### Error policies

- `before`: a veto is the only way to stop an action on purpose. Any other error, and a timeout, fails the operation and rolls its transaction back. Silently skipping a before handler could bypass a check, so the engine does not.
- `resolve`: an error or a timeout is logged and the handler is skipped, so one plugin cannot break a resolution. `getTimezone()` falls back to the instance zone.
- `permission.check` (`denies`): every handler runs. A `false` denies. A handler that throws, or returns a promise, denies too (the check fails closed).
- `after`: a failing handler is logged and rethrown, so the outbox retries the delivery (up to the outbox's retry limit). After the last attempt the delivery is dead; the instance records a `core:hook.failed` audit entry on its own pool. The action that emitted the event is never affected.
- `wrap`: errors propagate to the caller.
- Timeouts: every `before` and `resolve` call, and every `after` call, is limited to 5 seconds (`HOOK_TIMEOUT_MS`). The timer guards one call; it holds no state.

### Names

- A core point keeps its name (`user.created`). Its outbox event is `core:<point>`.
- A plugin's point `<ns>:<name>/<point>` is the event `<ns>:<name>.<point>`, because outbox names have one colon.
- An `after` handler's outbox name is `hook:<owner>.<point>.<id>` with the colons and slashes replaced by dots. The id comes from the registration (`options.id`) or counts up per plugin and point in registration order. The name keys the deliveries, so it must not change.
- Handler ids are lowercase letters, digits and hyphens. A duplicate id for the same owner and point is an error.

### Registration checks and definitions

- Registering a handler in a mode the point does not support is an error, checked against a table of core's modes (kept beside the engine, typed against the SDK's core points) and against the modes a plugin's manifest declares for its points.
- `defineHook(name, schema)` defines `<owner>/<name>`. Its payload is validated with the schema on every `run`. Only plugins define points, and each name is defined once.
- `removePlugin(owner)` drops a plugin's registrations and definitions before its setup runs again.

### The outbox seams

- `user.created`, `user.updated`, `user.deleted` and `group.changed` are `after` points. The groups snapshot and the user events run them with the transaction of the change.
- `auth.login` is recorded by the trigger `outbox_session_login` (migration `auth-login-outbox`) with the payload `{ userId, sessionId }`. The engine delivers it; the dispatcher's per-minute schedule (the safety net for a missed wake-up) dispatches the row, so the handlers run within about a minute.
- `time.timezone` is connected to `getTimezone()` at startup. Its payload carries the ids of the protocol, the meeting type and the user; `getTimezone()` validates the answer and logs an invalid one.
- `permission.check` is connected to the permission policy at startup. Until a plugin registers a handler, it denies nothing.

### Which plugins run

The engine's `activeOrder` reads a list that the plugin registry sets (`setActivePlugins`, P3-9). Until a resolution is applied, the list is empty and only core's handlers run. The list is per process, as the registry is; it is derived from the enabled set, which every instance re-reads, so it does not decide anything by itself.

## Consequences

- The SDK's `Hooks` gains `run`, `RunOptions` and `RunResult`; `permission.check` handlers are synchronous; `group.changed` carries the per-user payload. These are changes to the plugin contract. The API snapshot of the plugin SDK (P3-11) records them.
- `user.created` events carry the name and the email of the new user, as the design specifies. They are stored in the outbox until delivered and removed by the seven-day cleanup; a dead delivery keeps its event until it is redelivered or removed. Handlers that send data elsewhere must treat these fields as personal data.
- A sign-in event reaches its handlers within about a minute of the sign-in, because it is dispatched by the schedule rather than woken by the transaction.
- A plugin that is disabled keeps its registrations in memory until the process restarts or its setup runs again. Its handlers are skipped, so nothing runs for it.
- Core points without a feature yet (protocols, documents, rules, webhooks, mention hooks, SEO hooks) are declared by the SDK but are not fired. Each task that adds a feature fires its points through `run` and adds a test.
- Because every instance registers the same handlers at startup, the engine holds no state that changes what a request does. Shared state stays in the database (the outbox and the trigger) and on the bus.
- Each `run` creates one mutable `HookContext` that `before` handlers (second argument) and `wrap` handlers (third argument) share, so plugins can pass data to later handlers without changing the payload. A run with `inner` on a point that permits both `before` and `wrap` runs the `before` handlers first, then the wrap chain. `after`, `resolve` and `collect` handlers get no context. The context lives for one call only, so the engine still holds no state.
