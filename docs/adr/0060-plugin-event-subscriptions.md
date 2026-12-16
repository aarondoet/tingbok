# ADR 0060: Plugins subscribe to plugin events

- Status: accepted
- Date: 2026-12-16

## Context

A plugin can emit its own events (`ctx.events.define`, named `<ns>:<name>/<event>`). Until now those events reached only webhooks. A plugin that wanted to react inside the host to another plugin's event had to ask that plugin to declare a hook point for it, which meant a change to the producer for every consumer.

Hook points already have a delivery path: an `after` handler is registered with the outbox under a handler name, and it runs at least once after commit. The outbox's subscriptions accept any valid outbox event name, including the slash form of plugin events.

## Decision

1. **A plugin may observe an event with `hooks.after(<ns>:<name>/<event>, handler)`.** The handler gets the event's payload. The payload is typed when the producer augments the `PluginEvents` interface, as it does for hook points.
2. **Boundary:** a plugin observes its own events and the events of the plugins it declares as dependencies, of any kind (required, optional or recommended). Any other event throws at registration, so a plugin cannot silently depend on a plugin it does not declare. An optional dependency that is not installed leaves its handler dormant, as for hook points.
3. **Only `after` observes events.** `before`, `wrap`, `resolve` and `collect` stay the modes of hook points.
4. **A declared hook point wins.** A name that a manifest declares as a hook point, or that a plugin defined at runtime with `defineHook`, keeps its hook-point meaning and its dotted outbox name. The event form is used only for a name that is neither, so the two cannot be confused: an event keeps its slash, a hook point's outbox name has a dot.
5. **Delivery is the existing `after` path:** the outbox, at least once, the retry limit, the dead-letter audit and the rule that an inactive plugin's handler does nothing.

## Consequences

- No new shared state: subscriptions are static configuration, built from the manifests on every instance, as the hook registrations are. Delivery relies on the outbox, which already has multi-instance tests.
- A producer that wants its events observed needs no change beyond `ctx.events.define`. Its consumers must name it as a dependency, which the manifest already requires for using its exports.
- A plugin event's payload is the JSON the producer validated against its schema. The events a plugin emits were stored as a JSON string, not an object, before this change (the producer wrote `::jsonb` on a JSON string); the emit now casts through text, as the core path does, so observers and webhooks receive the object.
- The testkit's `deliverEvents()` delivers a plugin's own outbox rows as well as its engine events, reading them through the migrating login, since a plugin's role may insert into its `_outbox` but not read it.
