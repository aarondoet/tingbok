# ADR 0039: Plugin client runtime

- Status: accepted
- Date: 2026-12-07

## Context

A plugin's client entry (`defineClient`) contributes what the browser shows: slot entries that appear in fixed places, overrides that replace a host component, navigation items, dashboard widgets, settings panels, editor extensions and pages under its own URLs. Other components need to read a plugin's exports (`usePlugin`) and its version (`usePluginVersion`), and a consumer must fall back when the plugin is absent, disabled or outside the range it needs.

Four constraints shape the design:

- Enablement is decided by the server and can change between requests, and the server runs several identical instances without sticky sessions (stateless-instances rule). The client runtime therefore cannot be a process-wide singleton: it is built from the enabled set that each request carries.
- A plugin that fails during setup must not leave half of its contributions behind.
- Server rendering and hydration must produce the same markup, so every registration is pure data and no browser API runs during setup.
- A component must not learn which plugin it belongs to from its own code, so a consumer's default version range is the one its plugin declares.

## Decision

**Building the runtime.** The root server load returns the enabled plugin ids (`activePluginIds()`). The root layout calls `runtimeFor(plugins)`, which maps each id to its bundled manifest and client entry (virtual modules from the plugin build) and skips ids that are not bundled. The result is set as the `RUNTIME_CONTEXT` for that render. A universal load reads the same list from `parent()`. Nothing about enablement is kept in process memory.

**Registration.** `ClientRuntime` runs each plugin's entry synchronously. Registrations are staged per plugin and committed only when the entry completes: a throwing entry, or one that returns a Promise, contributes nothing, and the failure is recorded in `failures`. Route shapes are checked within the plugin: two routes of the same shape are refused. A route is matched by its literal and parameter segments, and the most literal route wins.

**Contributions.**
- `ui.slot(name, component, { order, when })`: entries render in `order`, and `when` is evaluated at render time.
- `ui.override(key, component)`: the overrides of a key form a chain. Each override receives the component below it as `Original`, and the host component is the base of the chain. Without a runtime the host component renders.
- `ui.route(path, component, { public, title })`: pages at `/x/<namespace>/<name>/<path>` for signed-in users; with `public: true` they are also served at `/p/x/<namespace>/<name>/<path>`.
- `ui.navItem`, `ui.settingsPanel` (admin and user scopes), `ui.dashboardWidget`, `ui.editor.extension` and `ui.render`.

Each entry renders inside a `PluginScope`, which sets the plugin id as context. Plugin-owned components therefore get their own plugin's identity without passing it.

**Reading exports.** `@tingbok/plugin-sdk/client` exports `usePlugin(id, options?)` and `usePluginVersion(id)`. They read the host's `ClientAccess` from context. Without a host they return `undefined`, so a component can render alone in a test.
- `usePlugin` returns the exports of an enabled plugin whose version satisfies the effective range, and `undefined` otherwise. The effective range is the explicit `version` option when given (a range string, or `true`, `null` or `"*"` for any version), and otherwise the range the consumer's plugin declares in its manifest dependencies (`required`, then `optional`, then `recommended`), or any version when it declares none.
- `usePluginVersion` returns the installed version of an enabled plugin, whatever the ranges. It is `undefined` only when the plugin is absent.

**Public pages.** `/p/x/<namespace>/<name>/...` is served to anonymous visitors when the route is public. A non-public route redirects a signed-in user to the same path under `/x`, and an anonymous visitor to sign-in with a return path. The redirect for a signed-in user goes to `/x`, not to sign-in, because the sign-in page sends a signed-in user back, which would loop. The page uses a minimal layout: a skip link, the `public.header` slot, a sign-in link for anonymous visitors and a main landmark, without the application navigation.

**Scope of this decision.** The settings form was host-only until P3-10, which exports `SettingsForm` from the SDK's UI entry point. The end-to-end journeys activate the sample plugin through a test-only route, because enablement arrived with P3-9.

## Consequences

- Each request builds its own runtime from the enabled ids, so a plugin enabled on one instance is visible on the others once they read the same list. No instance keeps state that could disagree with another.
- A failed plugin disappears completely, so no partial UI from a broken plugin reaches a page. Its failures are kept in `failures` on the runtime, which the host does not yet display.
- Versions are read from the manifests bundled into the build, so a plugin that is enabled but not bundled is skipped rather than failing the page.
- `usePlugin` reads the runtime once while a component initialises. A plugin enabled or disabled while a page is open is not seen until the page is loaded again; live updates over the bus belong to P3-9.
- Asynchronous client setup is refused. A plugin that needs to fetch data before it registers must do it in a page load or an action instead.
- The server warns when a plugin reads another plugin it does not declare as a dependency. The client runtime warns the same way, once per reader and plugin pair, in development builds only (`import.meta.env.DEV` in `load.ts`; a production build passes no reporter and keeps no text). Decided by the owner on 2026-12-19.
- The runtime is revisited if the enablement list stops being available at render time, or if a plugin needs to register on the server for routes that are not pages.
- Since ADR 0102, a plugin's components load on demand (`lazy`), and only the protocol page with the editors loads the plugins' manifests. The other pages get a summary of them.
