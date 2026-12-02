# ADR 0010: Plugins talk to their UI through one generic remote function

- Status: accepted
- Date: 2026-12-02

## Context

Client-server calls use SvelteKit remote functions wherever possible. But remote functions are discovered from `*.remote.ts` files at build time, and third-party plugins should not need to follow SvelteKit's file conventions inside the host app.

## Decision

Plugins register *actions*, each with a Valibot input schema and a permission. Their client code calls them through one generic remote function, `callPluginAction(plugin, action, input)`, which validates, checks the permission and dispatches. Plugin HTTP *routes* exist only for external APIs, webhooks and feeds.

## Consequences

- Every plugin call gets the same validation, permission check and transaction handling as core remote functions.
- A disabled plugin's actions are rejected on every instance.
- Plugins stay independent of the host's file layout.
