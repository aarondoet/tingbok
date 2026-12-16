---
"tingbok": minor
---

Changed the plugin SDK so that methods with several positional arguments take one options object. A new option can now be added without breaking existing plugins.

Upgrade: a plugin that calls these methods must change its calls. The arguments keep their names and order inside the object:

- `ctx.protocols.editFrontMatter(protocolId, key, change, actor)` becomes `ctx.protocols.editFrontMatter({ protocolId, key, change, actor })`.
- `ctx.protocols.editBlocks(protocolId, lang, change, actor)` becomes `ctx.protocols.editBlocks({ protocolId, lang, change, actor })`.
- `ctx.protocols.exportPdf(protocolId, options, actor)` becomes `ctx.protocols.exportPdf({ protocolId, version, blockRef, actor })`, with the members of `options` spread into the object.
- `ctx.permissions.allows(actor, permission, options)` becomes `ctx.permissions.allows({ actor, permission, groups })`.
- `ctx.routes.add(method, path, route)` becomes `ctx.routes.add({ method, path, ...route })`.

The built-in plugins are updated in this release.
