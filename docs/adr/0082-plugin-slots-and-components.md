# ADR 0082: Slots and replaceable components of plugins

- Status: accepted
- Date: 2026-12-27

## Context

Plugins could add to the pages of the app, and not to the pages and cards of other plugins. The author of a plugin that extends another one, such as an action on a todo, had to ask for a change of that plugin. The parts that do this for the app (`Slot`, `Replaceable`) were in the app, where a plugin cannot import them.

## Decision

**The SDK has the components.** `Slot`, `Replaceable` and `PluginScope` are in `@tingbok/plugin-sdk/client`, and the app uses the same ones. The client runtime that the app puts into the component context answers `slots(name)` and `overrides(key)`.

**A plugin's names are `<plugin id>/<name>`**, like its hook points. It types their props by augmenting `PluginSlots` and `PluginComponents`, so `ctx.ui.slot` and `ctx.ui.override` check what others register.

**The manifest lists them** as `slots` and `components`. They are part of the API snapshot, so removing one is a breaking change that the version check finds. The version check also warns of one that no markup of the plugin renders. In development, the browser warns when somebody uses a name that its owner does not declare, which is mostly a typing mistake.

**The declared version range counts, as for exports.** What a plugin adds to a slot or a component of another one is left out while that plugin is disabled or its version is outside the range the adding plugin declares. The props may have changed.

Alternatives that were rejected:

- *Exporting components and letting others wrap them*: only one plugin could do it at a time, and only where the first one looks for the export.
- *Refusing undeclared names*: a mistake in one plugin would break the page of another.

## Consequences

- The props of a slot are part of a plugin's contract. The snapshot records the names and not the props, as for the payloads of hook points, so their author has to raise the version when they change.
- A contribution to a plugin that is only recommended or not declared at all works with any version of it.
