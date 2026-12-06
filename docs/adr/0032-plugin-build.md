# ADR 0032: The plugin build: identity in `package.json`, one owner per message key, one migrations folder per plugin

- Status: accepted
- Date: 2026-12-06

## Context

Plugins are bundled at build time (ADR 0005). The build has to find each plugin, evaluate its manifest, compile its messages with the core messages, and hand the plugin registry its modules. Three details need a decision.

- **The id comes first.** A manifest imports its own message references from a generated `i18n.gen.js`, and the generated keys carry the `plugin_<ns>_<name>_` prefix. So the build needs the plugin's id before it can evaluate the manifest, and it cannot read the id from the manifest.
- **Ownership of message keys.** A plugin's own messages are compiled with the prefix; a translation (in `translations/`) gives another text for a key that some other source owns.
- **Migrations.** Each plugin keeps its own tables in its own schema (ADR 0006), so its migrations must stay separate.

## Decision

- **Identity.** The plugin folder's `package.json` has a `tingbokPlugin` object with `id`, `manifest`, and optionally `server` and `client`. The build reads it without evaluating any code and checks that the manifest's `id` is the same. The same shape serves workspace folders and npm packages.
- **Message keys.** A source is core or one plugin. Core's keys are unprefixed. A plugin's own keys get `plugin_<ns>_<name>_` (hyphens become underscores). Each key has exactly one owner: a key that two sources define as their own is an error. A translation is an entry under the translation folder with a full key. It is dropped with a warning when no source defines the key, or when it does not fit the owner's signature: it uses an input the message does not have, annotates an input with another function, or uses a markup tag the message does not have. A translation may use fewer inputs and tags than the owner.
- **Validation.** Plugin manifests are checked with the SDK's manifest rules. Two plugins whose message prefixes collide are an error. A required or optional dependency on a built-in plugin must be satisfied by the bundled version, or the build fails. Recommended dependencies never fail the build.
- **Migrations.** `virtual:plugins/migrations` lists each plugin's own `drizzle/` folder. Nothing is merged, so each plugin runs its migrations in its own schema and table.
- **Virtual modules.** `virtual:plugins/manifests`, `servers`, `clients` and `migrations` are generated from the loaded plugins. Manifests are evaluated through Vite's module runner so that their message references resolve.
- **Test-only sample.** The sample plugin in `tests/fixtures/plugins/sample` joins the build only with `TINGBOK_TEST_ROUTES=1`, like the other test fixtures.

## Consequences

- A plugin's `package.json` declares its id, which is one field more than the design lists. A check at build time keeps it consistent with the manifest.
- Translations can be added or removed without breaking the build: a stale translation produces a warning, not an error.
- Routes are not part of the build (see `docs/decisions.md`): the client entry registers its pages only when it runs, so route conflicts are checked then.
- `tingbok-plugin` runs from the repository's TypeScript sources with Node's type stripping. Node does not strip types inside `node_modules`, so the packaged command needs compiled output (SDK packaging, P3-12).
