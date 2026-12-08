# ADR 0040: Plugin enablement and activation

- Status: accepted
- Date: 2026-12-07

## Context

An administrator enables and disables plugins while several identical instances serve the same database without sticky sessions (stateless-instances rule). Enabling a plugin changes its routes, its jobs, its hooks, its message sources and, for a browser, its client entry, and a plugin that needs another plugin changes with it. Every instance must apply the same change without a restart, and a disabled plugin must stop contributing everywhere.

Three constraints shaped the design:

- Enablement is decided from stored state, never from process memory: an instance that misses a message must still converge.
- A plugin whose server setup fails must not run on that instance, while the others keep running.
- A browser page is a fixed value: its client runtime is built once per page (ADR 0039), and there is no push channel to open pages in this release.

## Decision

**Stored state.** `plugin_state` holds one row per plugin: whether it is enabled, the installed version and `enable_seq`, which orders message sources by recency (most recently enabled first). `plugin_activation` holds one row with the activation `epoch`. A change runs in one transaction: it writes the row, bumps the epoch, writes the audit entry, records the plugin's hook event in the outbox and publishes `plugin` with the new epoch on the bus.

**Applying a change.** Each instance subscribes to the `plugin` channel and resyncs after a bus outage. A message or a resync starts a re-read; concurrent requests share one read, and a change that arrives during a read runs the read again, so no change is lost. Requests also re-read when the last read is older than 30 seconds. The read builds the registry's resolution (dependencies first, blocked plugins with their reasons) and the message sources. Plugins whose server setup failed on this instance are left out of the read.

**Server setup.** Each bundled plugin's `setup` runs once at startup, after the permissions and the bus start and before the job queue starts, so the queue receives the declared jobs. The setup receives a context whose services are this instance's: the plugin's own database handle, the logger, the instance configuration, the settings, the hooks, its registrations, the other plugins' exports, the user's language and the instance time zone. Services that this release does not provide throw `PluginServiceUnavailable` when used. Permissions answer "no" until the host can answer, so a plugin never gets more than the host gives it.

**Exports between plugins.** A setup's return value is its exports. Another plugin reads them with `ctx.plugins.get(id, options?)`, which answers only while the plugin is active on the instance, has not failed, and satisfies the range the consumer declares (or the explicit `version` option).

**Browsers.** The root layout builds the client runtime from the enabled plugins and carries the epoch. A page reloads on its next navigation when the epoch differs from the one it loaded. `usePluginAccess()` returns the component's access once, at initialisation, for reads in `$derived` values. Its methods read the page's runtime when they are called, so a derived value re-evaluates correctly after initialisation, where `usePlugin` would throw.

**First start.** On a database whose enablement was never stored (no `plugin_state` row and the epoch at 0), the built-in plugins are enabled in build order (the `plugins.config.ts` order), through the same enable command an administrator uses. The check and the enabling run under a session advisory lock on a connection of its own, so instances starting together enable them once; the second finds the enablement stored. A later start never runs it again, so a built-in added by an upgrade stays disabled until an administrator enables it. Third-party plugins (every namespace but `builtin`) are never enabled by the first start: installing one puts its code into the image, and an administrator decides when it runs. On a database where nothing was enabled or disabled yet, because the build has no built-in, each start finds the enablement unstored and again has nothing to enable.

**Settings.** The admin page shows the global settings of each bundled plugin that declares them, through the host-only settings form. The titles and descriptions of its fields are resolved on the server from the plugin's own messages (`virtual:plugins/messages`, server only). Saving validates the patch against the schema in the store's transaction and returns the schema's issues to the form.

**Removing data.** Purge drops the plugin's schema and its login role, deletes its stored settings and copies its pending outbox events to the core outbox, all in one transaction with the audit entry. The page offers it only for a disabled plugin whose schema exists, and the administrator types the plugin's id to confirm. A purge of a plugin without a schema does nothing.

**Reporting a change.** Disabling asks for confirmation on the page. An enable or disable raises the epoch, so the administrator's own page reloads at once, which a form's result would not survive. Both therefore redirect to the page with the change in its URL (`?enabled=` or `?disabled=`, and `also=` for each plugin that started or stopped with it), and the server renders the message from it, with and without JavaScript. Only ids of bundled plugins are named, and the message shows only while the plugin is in the state the URL says.

## Consequences

- A change is visible on every instance within the bus latency, or at the latest after 30 seconds on a request, even when a message is lost.
- An open browser page shows a change only after its next navigation. A live push to open pages would need a browser channel that this release does not have.
- A setup that fails on one instance leaves its plugin out on that instance only; each instance runs its own setups at startup, logs the failure, and keeps the other plugins running.
- A plugin cannot audit its own writes in this release (`audit: true` actions are refused, and `ctx.audit.write` is unavailable), and it cannot check permissions until the host provides them.
- Hook events are the only way a plugin learns of its enablement; there are no `onEnable` or `onDisable` callbacks in the SDK.
