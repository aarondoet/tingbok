---
"tingbok": minor
---

Changed the plugin SDK: `ctx.permissions.can` and `ctx.permissions.require` are gone, because they never answered yes; use `ctx.permissions.allows`. The hook point `protocol.update-meta` no longer accepts `before` handlers, which never ran. The conformance checks now also fail when a plugin declares a hook point that it does not define, and the version check warns of one that is never fired.
