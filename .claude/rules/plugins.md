---
paths:
  - "src/plugins/**"
  - "packages/plugin-sdk/**"
  - "plugins/**"
---

# Plugins

- Built-in plugins (`src/plugins/builtin/<name>/`) use **only the public SDK** (`packages/plugin-sdk`), exactly like third-party plugins. No private shortcuts into core.
- Official plugins (`plugins/<name>/`, `tingbok:<name>`) meet the same standards but are not in the default build: never list them in `plugins.config.ts`, and never add a special case for them to the app or the image builder. `npm run official:check` enforces their shape (see "Official plugins" in `CONTRIBUTE.md`).
- Plugins are bundled at build time (listed in `plugins.config.ts`, append-only) and enabled or disabled at runtime by admins. A disabled plugin's routes, actions, hooks, slots and messages are inactive on every instance; enablement changes propagate over the bus.
- **Database isolation:** each plugin has its own PostgreSQL schema and login role (`plugin_<ns>_<name>`) with its own small pool. A plugin never reads or writes tables it does not own; it reaches other data through the SDK (`ctx.protocols`, `ctx.people`, hooks). Core reads plugin data only through the plugin's public API.
- **Acting user (ADR 0081):** actions, routes and page loads act for their caller, hooks, events, jobs and `setup` for the system. The context and the exports of other plugins check that actor, so no method takes one. Go beyond the caller only with `ctx.asSystem(fn)`, for the one step that needs it, after checking what the caller may ask for. Own exports answer for whoever calls; one that only its caller can judge starts with `requireSystem`.
- **Client calls** go through the generic `callPluginAction` remote function to actions the plugin registers with Valibot schemas and a permission. Plugin HTTP routes exist only for external APIs, webhooks and feeds.
- **Hooks:** `before` hooks may patch or veto within a timeout; `after` hooks are delivered through the outbox (at least once, so handlers are idempotent); `resolve` hooks return a value (first non-`undefined` wins by dependency order and priority).
- **Settings** are declared with Valibot schemas; `secret` fields are encrypted at rest, never returned to the client, and redacted from audit logs.
- **Messages:** own messages in `messages/`, translations of others' messages in `translations/`. Built-in plugins are complete in `en` and `de`.
- **Signatures:** the SDK takes option objects for every method with three or more positional parameters (`ctx.protocols.editFrontMatter({ protocolId, key, change })`), so a new option is additive. Two positional arguments are allowed when both are required.
- **Public API changes** (actions, hooks, settings, exported types) update the plugin's API snapshot and bump its manifest `version` (CI job `plugin-versions`).
- Every rule for core applies to plugins too: statelessness, atomicity, confidentiality, permissions, no hard-coded text, 100% coverage. Follow the `add-plugin` skill.
